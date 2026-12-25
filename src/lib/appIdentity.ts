/**
 * Kaimu's identity, kept in one place so upstream KAI merges stay small.
 *
 * Kaimu runs ALONGSIDE an installed KAI. The bundle identifier separates the
 * app-data dir, but `~/.kai` and the keychain service are identifier-blind, so
 * they need their own names or both apps would write the same sessions, locks
 * and API keys. The Rust twin is `src-tauri/src/modules/identity.rs`.
 *
 * Project-level `.kai/` (rules, skills, sandbox.json) is NOT renamed: it is
 * committed to repos and must keep working in both apps.
 */
export const APP_HOME_DIR = ".kaimu";
export const APP_KEYRING_SERVICE = "kaimu";

export const REPO_URL = "https://github.com/SasaVD/kaimu";
export const UPSTREAM_URL = "https://github.com/Omodaka9375/kai";

/**
 * Upstream's updater would replace Kaimu with stock KAI. New KAI versions are
 * merged by hand from the `upstream` remote instead.
 */
export const UPDATES_ENABLED: boolean = false;
