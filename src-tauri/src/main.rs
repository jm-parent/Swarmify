// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let mut args = std::env::args();
    if args.nth(1).as_deref() == Some("--swarmify-hook") {
        let event = args.next().unwrap_or_default();
        std::process::exit(swarmify_lib::hooks::run_hook(&event));
    }
    swarmify_lib::run()
}
