//! Names that keep Kaimu's state apart from an installed KAI. The bundle
//! identifier covers the app-data dir only; the home folder and the keychain
//! service need their own. Twin of `src/lib/appIdentity.ts`.
//!
//! Project-level `.kai/` folders are deliberately not renamed: they are
//! committed to repos and must work in both apps.

/// Folder in the user's home holding sessions, audit log, shadow copies, etc.
pub const APP_HOME_DIR: &str = ".kaimu";
/// Keychain service for API keys.
pub const KEYRING_SERVICE: &str = "kaimu";
