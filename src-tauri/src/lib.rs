mod chat;
pub mod hooks;
mod github;
mod images;
mod persistence;
mod agent_log;
mod pty;
mod review_comments;
mod correction_archive;
mod orchestrator_model;
mod review_correction;
mod review_dispatch;
mod review_merge;
mod reviews;
mod workspaces;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let db = persistence::init(app.handle()).map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            app.manage(db);
            app.manage(pty::PtyState::default());
            app.manage(chat::ChatState::default());
            app.manage(reviews::ReviewLocks::default());
            app.manage(review_correction::CorrectionLocks::default());
            let hooks_dir = app.path().app_data_dir()?.join("hooks");
            hooks::prepare_hooks_dir(&hooks_dir)?;
            app.manage(hooks::HooksState {
                dir: hooks_dir,
                started_at_ms: hooks::now_ms(),
            });
            let workspaces_root = app.path().app_data_dir()?.join("workspaces");
            review_correction::interrupt_running_corrections(&workspaces_root);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            images::images_dir,
            images::import_image,
            images::save_image_bytes,
            images::save_sanitized_svg,
            images::copy_image_file,
            images::purge_unused_images,
            agent_log::append_agent_log,
            agent_log::read_agent_log,
            agent_log::delete_agent_log,
            agent_log::agent_log_path,
            workspaces::list_workspaces,
            workspaces::create_workspace,
            workspaces::rename_workspace,
            workspaces::mark_opened,
            workspaces::delete_workspace,
            persistence::load_board,
            persistence::save_board,
            persistence::load_chat,
            persistence::save_chat,
            persistence::write_text_file,
            persistence::read_text_file,
            chat::chat_send,
            chat::chat_cancel,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            pty::detect_clis,
            hooks::read_card_signals,
            hooks::install_hooks,
            hooks::uninstall_hooks,
            hooks::hooks_status,
            github::github_detect_repo,
            github::github_list_items,
            reviews::list_review_reports,
            reviews::read_review_report,
            reviews::dismiss_review_report,
            reviews::record_review_outcome,
            reviews::close_review,
            reviews::create_review,
            correction_archive::archive_correction,
            correction_archive::get_archive_dir,
            correction_archive::set_archive_dir,
            orchestrator_model::get_orchestrator_model,
            orchestrator_model::set_orchestrator_model,
            review_dispatch::read_review_plan,
            review_dispatch::clear_review_plan,
            review_dispatch::record_review_reviewers,
            review_dispatch::review_files_exist,
            review_dispatch::prepare_review_worktree,
            review_dispatch::check_review_worktree,
            review_comments::read_review_comments,
            review_comments::publish_review_comment,
            review_comments::publish_review_comments_auto,
            review_comments::publish_review_comments_now,
            review_comments::reject_review_comment,
            review_comments::check_review_target,
            review_comments::read_pr_states,
            review_correction::start_correction,
            review_correction::dispatch_dev_plan,
            review_correction::dev_plan_ready,
            review_correction::read_correction,
            review_correction::resume_correction,
            review_correction::record_control_review_outcome,
            review_correction::report_control_review_failure,
            review_correction::record_task_result,
            review_correction::record_dev_failures,
            review_correction::read_task_result,
            review_correction::raise_task_decision,
            review_correction::start_task,
            review_correction::read_review_blocking_count,
            review_correction::read_control_block_motif,
            review_correction::read_test_result,
            review_correction::test_failures_block_verdict,
            review_correction::read_review_thread_counts,
            review_correction::answer_decision,
            review_correction::acknowledge_alert,
            review_correction::report_correction_dispatch,
            review_correction::report_dev_dispatch_refusal,
            review_correction::report_late_commit,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
