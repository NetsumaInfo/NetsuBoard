//! Tauri glue for collaborative projects. The engine lives in the `netsuboard-collab` crate
//! (`docs/collab.md`); this module only adapts it to the webview — commands and the media protocol.

pub mod commands;
pub mod protocol;

pub use netsuboard_collab::{blobs, doc, error, identity, ids, net, ops, service};

/// Starts the engine on Tauri's own tokio runtime, the one the webview commands already run on.
pub fn spawn_service() -> service::CollabService {
    let tauri::async_runtime::RuntimeHandle::Tokio(handle) = tauri::async_runtime::handle();
    netsuboard_collab::runtime::install(handle);
    service::CollabService::spawn()
}
