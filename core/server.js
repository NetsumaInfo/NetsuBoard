// @ts-check
// core/server.js
// Point d'entrée du service Node "core" (headless). La coquille Tauri spawn ce process.
// Un seul serveur HTTP local : média (Range/stream) + RPC (WS/SSE).
// La coquille Tauri spawn ce process et le webview tape sur http://127.0.0.1:NR_CORE_PORT.

// Node imprime `ExperimentalWarning: SQLite…` sur stderr au 1er require('node:sqlite') (avec préfixe
// `(node:PID)`) → capté en ROUGE `[error]` dans le journal alors que c'est bénin (avertissement, pas
// erreur). On l'étouffe À LA SOURCE avant tout chargement de module qui tire node:sqlite. Les vrais
// avertissements passent toujours (process.on('warning') dans logbus les émet en niveau `warn`).
const _emitWarning = process.emitWarning.bind(process);
process.emitWarning = (warning, ...rest) => {
  const type = typeof rest[0] === "object" && rest[0] ? rest[0].type : rest[0];
  const msg = typeof warning === "string" ? warning : warning && warning.message;
  if (type === "ExperimentalWarning" && /\bSQLite\b/i.test(String(msg))) return;
  return _emitWarning(warning, ...rest);
};

// Purge les dérivés de la session précédente AVANT de charger RPC et ses sidecars. C'est le filet de
// sécurité après crash ; le chemin normal les supprime déjà à la fermeture.
const sessionCache = require("./sessionCache");
sessionCache.resetSync();

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { serveFile, streamMedia, mediaGuard } = require("./media-server");
const { serveYoutube } = require("./ytstream");
const { createRpc } = require("./rpc");
const { killSidecars } = require("./sidecars");
const { ffBin, NR_HOME } = require("./config");
const { getCapabilities } = require("./export/capabilities");
const { refreshYtDlpForAppVersion } = require("./ytdlpUpdate");
const { controlRequestAllowed, mediaCorsHeaders } = require('./httpSecurity');

const HOST = "127.0.0.1";
// Port IMPOSÉ par la coquille Tauri (elle en choisit un libre et le sert au renderer via
// `nr_core_port`) : il fait autorité, et un conflit se règle par un redémarrage qui en reprendra un
// autre. Lancé seul (`npm run core`), le service balaie lui-même la plage — sinon un port occupé
// laissait l'app sans backend.
const FIXED_PORT = Number(process.env.NR_CORE_PORT) || 0;
// Plage DISJOINTE de celle de NetsuRush (8730-8749) : les deux applications tournent côte à côte, et
// un balayage qui démarre sur la même base ferait tomber le core de l'une sur le port de l'autre.
// Base 43117 : non assignée par l'IANA, sous la plage éphémère de Windows (49152+), loin des ports
// de développement (8000-9000) qu'un serveur local tiers occupe facilement.
const PORT_FIRST = 43117;
const PORT_SPAN = 20;

const rpc = createRpc();

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://${HOST}`);

  // RPC/SSE/health accept only the Tauri origin or a loopback dev/served renderer. CORS `*` here is
  // a browser-to-loopback confused-deputy primitive: a public web page could invoke ffmpeg, open
  // paths, or mutate local state. Requests from local non-browser integrations carry no Origin.
  const guardedControlRoute = u.pathname === '/rpc' || u.pathname === '/events' || u.pathname === '/healthz';
  const rendererAllowed = controlRequestAllowed(req.headers);
  if (guardedControlRoute && !rendererAllowed) {
    res.writeHead(403).end('forbidden origin');
    return;
  }
  if (guardedControlRoute && req.headers.origin) {
    res.setHeader("Access-Control-Allow-Origin", String(req.headers.origin));
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "content-type,x-nr-token");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  }
  if (req.method === "OPTIONS") {
    res.writeHead(guardedControlRoute ? 204 : 403).end();
    return;
  }

  if (u.pathname === "/healthz") {
    // `app` identifie le service : un client qui balaie la plage de ports doit pouvoir écarter un
    // logiciel tiers qui répondrait 200 sur le même port.
    res.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ ok: true, app: "netsuboard", port: activePort, channels: rpc.channels.length }));
    return;
  }
  // The app's page reads its media back (music decoding, export frames); see mediaCorsHeaders.
  if (u.pathname === "/media" || u.pathname === "/stream") {
    // On every answer, also to a tile that sends no Origin: without it the browser would hand the
    // tile's cached copy, which grants nothing, to the export reading the same file.
    res.setHeader("Vary", "Origin");
    const cors = mediaCorsHeaders(req.headers.origin);
    if (cors) for (const [k, val] of Object.entries(cors)) res.setHeader(k, val);
  }
  if (u.pathname === "/media") {
    if (mediaGuard(req, res, u)) return;
    serveFile(req, res, u.searchParams.get("p"));
    return;
  }
  if (u.pathname === "/stream") {
    if (mediaGuard(req, res, u)) return;
    streamMedia(req, res, {
      p: u.searchParams.get("p"),
      t: parseFloat(u.searchParams.get("t") || "0") || 0,
      mode: u.searchParams.get("mode") === "copy" ? "copy" : "enc",
      ffmpegBin: ffBin("ffmpeg"),
    });
    return;
  }
  // Flux YouTube relayé (lecture sans iframe, cf. core/ytstream.js). Même garde que /media : hôte
  // local + jeton, et pas d'en-tête CORS (une page tierce ne doit pas pouvoir lire la réponse).
  if (u.pathname === "/ytstream") {
    if (mediaGuard(req, res, u)) return;
    void serveYoutube(req, res, u.searchParams.get("id"));
    return;
  }
  if (rpc.handle(req, res, u)) return;

  res.writeHead(404).end("not found");
});

let activePort = FIXED_PORT || PORT_FIRST;

// Le port retenu est publié sur disque : les clients HORS processus (diagnostic, nettoyage de session) n'ont
// aucun autre moyen de le connaître, et le renderer Tauri, lui, le tient de la coquille.
function publishPort(port) {
  process.env.NR_CORE_PORT = String(port);
  try {
    fs.mkdirSync(NR_HOME, { recursive: true });
    fs.writeFileSync(path.join(NR_HOME, "core-port.json"), JSON.stringify({ port, pid: process.pid, url: `http://${HOST}:${port}` }));
  } catch (error) {
    console.warn("core: port not published (out-of-process clients will have to search for it)", String(error));
  }
}

function onListening() {
  activePort = /** @type {any} */ (server.address())?.port || activePort;
  publishPort(activePort);
  rpc.publishAgent(activePort);
  console.log(`NetsuBoard core: http://${HOST}:${activePort} (${rpc.channels.length} channels)`);
  // Chauffe la sonde d'encodeurs en arrière-plan : NetsuCut récupère ensuite immédiatement le bon
  // moteur NVENC/AMF/QSV (ou son repli CPU) au premier survol.
  void getCapabilities()
    .then((caps) => console.log(`Video encoders: ${caps.hwEncoders.join(', ') || 'CPU'}`))
    .catch((error) => console.warn('Encoder probe unavailable, falling back to CPU:', String(error)));
  // Refreshes yt-dlp on the first boot of a new application version, and on that boot only. In the
  // background: the check is one HTTPS request, but a version gap downloads a new binary, and no
  // link on a board should wait for that.
  void refreshYtDlpForAppVersion()
    .catch((error) => console.warn('yt-dlp: update skipped:', String(error)));
}

server.on("listening", onListening);

server.on("error", (err) => {
  if (/** @type {any} */ (err).code !== "EADDRINUSE") {
    console.error("core server error:", err);
    void shutdown(1);
    return;
  }
  // Port pris : une autre instance de NetsuRush, une session de développement, ou un logiciel tiers.
  // Quand la coquille impose le port, elle est la seule à savoir lequel le renderer interrogera :
  // en changer ici rendrait le service introuvable — elle en choisit un autre au redémarrage.
  if (FIXED_PORT) {
    console.error(`core: port ${FIXED_PORT} already in use; the application will pick another one on restart.`);
    void shutdown(1);
    return;
  }
  const next = activePort + 1;
  if (next >= PORT_FIRST + PORT_SPAN) {
    console.error(`core: no free port between ${PORT_FIRST} and ${PORT_FIRST + PORT_SPAN - 1}.`);
    void shutdown(1);
    return;
  }
  console.warn(`core: port ${activePort} busy, trying ${next}.`);
  activePort = next;
  server.listen(activePort, HOST);
});

server.listen(activePort, HOST);

let shuttingDown = false;
async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try { rpc.stopCache?.(); } catch {}
  // Efface la présence AVANT de mourir : une pipe coupée sans SET_ACTIVITY null laisse Discord
  // afficher « joue à NetsuBoard » quelques secondes de plus.
  try { rpc.stopDiscord?.(); } catch {}
  // Referme les projets .netsu ouverts : sans ce repli du journal WAL, un `-wal` reste à côté de
  // chaque fichier et la prochaine ouverture repart d'un journal à rejouer.
  try { rpc.closeProjects?.(); } catch (e) { console.error("netsu: could not close projects", e); }
  try { killSidecars(); } catch {} // tue les daemons python avant de supprimer leurs fichiers de travail
  await sessionCache.cleanup();
  await new Promise((resolve) => {
    try { server.close(resolve); } catch { resolve(); }
  });
  process.exit(code);
}

// La coquille Tauri écrit cette commande dans stdin avant son kill de secours. Contrairement à un
// `Child.kill()` Windows, ce chemin laisse Node arrêter Python et vider le cache de session.
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  if (String(chunk).split(/\r?\n/).some((line) => line.trim() === "shutdown")) void shutdown(0);
});
process.stdin.resume();

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => void shutdown(0));
}
