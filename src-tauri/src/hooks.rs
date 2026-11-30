//! Supervision hooks: receives CLI hook events for the supervision status feature.

/// Maps a CLI hook event to a card state, or `None` when the event is ignored.
fn map_event(event: &str, notification_type: Option<&str>) -> Option<&'static str> {
    match event {
        "UserPromptSubmit" | "PreToolUse" | "PostToolUse" => Some("running"),
        "PermissionRequest" => Some("waiting"),
        "Stop" => Some("idle"),
        "Notification" => match notification_type {
            Some("permission_prompt" | "elicitation_dialog") => Some("waiting"),
            _ => None,
        },
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::map_event;

    #[test]
    fn running_events_map_to_running() {
        assert_eq!(map_event("UserPromptSubmit", None), Some("running"));
        assert_eq!(map_event("PreToolUse", None), Some("running"));
        assert_eq!(map_event("PostToolUse", None), Some("running"));
    }

    #[test]
    fn stop_maps_to_idle() {
        assert_eq!(map_event("Stop", None), Some("idle"));
    }

    #[test]
    fn permission_request_maps_to_waiting() {
        assert_eq!(map_event("PermissionRequest", None), Some("waiting"));
    }

    #[test]
    fn notification_permission_prompt_maps_to_waiting() {
        assert_eq!(
            map_event("Notification", Some("permission_prompt")),
            Some("waiting")
        );
    }

    #[test]
    fn notification_elicitation_dialog_maps_to_waiting() {
        assert_eq!(
            map_event("Notification", Some("elicitation_dialog")),
            Some("waiting")
        );
    }

    #[test]
    fn notification_idle_prompt_is_ignored() {
        assert_eq!(map_event("Notification", Some("idle_prompt")), None);
    }

    #[test]
    fn notification_without_decision_type_is_ignored() {
        assert_eq!(map_event("Notification", Some("auth_success")), None);
        assert_eq!(map_event("Notification", None), None);
    }

    #[test]
    fn unknown_event_is_ignored() {
        assert_eq!(map_event("SomethingElse", None), None);
        assert_eq!(map_event("", None), None);
    }
}
