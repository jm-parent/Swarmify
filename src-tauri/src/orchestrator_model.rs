use rusqlite::Connection;
use tauri::{AppHandle, Manager};

use crate::persistence::Db;

const ORCHESTRATOR_MODEL_KEY: &str = "orchestrator_model";
const ORCHESTRATOR_MODELS: [&str; 3] = ["claude-haiku-5.5", "claude-sonnet-5.5", "claude-opus-5.5"];

pub(crate) fn get_model_in(conn: &Connection) -> Result<Option<String>, String> {
    match conn.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        [ORCHESTRATOR_MODEL_KEY],
        |row| row.get::<_, Option<String>>(0),
    ) {
        Ok(value) => Ok(value),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub(crate) fn set_model_in(conn: &Connection, model: &str) -> Result<(), String> {
    if !ORCHESTRATOR_MODELS.contains(&model) {
        return Err("Modèle de l'orchestrateur inconnu.".to_string());
    }
    conn.execute(
        "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?1, ?2)",
        [ORCHESTRATOR_MODEL_KEY, model],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn get_orchestrator_model(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        get_model_in(&conn)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn set_orchestrator_model(app: AppHandle, model: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        set_model_in(&conn, &model)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{get_model_in, set_model_in};
    use crate::workspaces::test_support::memory_db;

    #[test]
    fn set_model_in_refuse_un_modele_inconnu_sans_le_stocker() {
        let conn = memory_db();

        assert!(set_model_in(&conn, "gpt-inconnu").is_err());
        assert_eq!(get_model_in(&conn).expect("lecture du modèle"), None);
    }

    #[test]
    fn set_model_in_aller_retour_renvoie_le_modele_enregistre() {
        let conn = memory_db();

        set_model_in(&conn, "claude-opus-5.5").expect("un modèle connu doit être enregistré");

        assert_eq!(
            get_model_in(&conn).expect("lecture du modèle"),
            Some("claude-opus-5.5".to_string())
        );
    }
}
