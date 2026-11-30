import { useEffect, useState } from "react";
import { Board } from "./canvas/Board";
import { BoardContext } from "./canvas/boardStore";
import { ChatHistory } from "./chat/ChatHistory";
import { HomeScreen } from "./workspaces/HomeScreen";
import { WorkspaceSwitcher } from "./workspaces/WorkspaceSwitcher";
import { useWorkspaceStore } from "./workspaces/workspaceStore";
import "./App.css";

function App() {
  const loaded = useWorkspaceStore((s) => s.loaded);
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeId = useWorkspaceStore((s) => s.activeId);
  const open = useWorkspaceStore((s) => s.open);
  const [screen, setScreen] = useState<"board" | "history">("board");

  useEffect(() => {
    void useWorkspaceStore.getState().load();
  }, []);

  if (!loaded) return null;
  if (workspaces.length === 0) return <HomeScreen />;

  const activeName = workspaces.find((w) => w.id === activeId)?.name ?? "";

  return (
    <div className="app">
      <WorkspaceSwitcher onOpenHistory={() => setScreen("history")} />
      {screen === "history" && activeId && (
        <ChatHistory workspaceId={activeId} workspaceName={activeName} onBack={() => setScreen("board")} />
      )}
      {/* Les boards restent montés même quand l'historique s'affiche : aucune session n'est interrompue. */}
      {Object.entries(open).map(([id, { store }]) => (
        <div
          key={id}
          className="workspace-view"
          style={{ display: id === activeId && screen === "board" ? undefined : "none" }}
        >
          <BoardContext.Provider value={store}>
            <Board onOpenHistory={() => setScreen("history")} />
          </BoardContext.Provider>
        </div>
      ))}
    </div>
  );
}


export default App;
