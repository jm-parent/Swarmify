import { ConfirmDialog } from "../ConfirmDialog";

interface DeleteGroupConfirmProps {
  count: number;
  onKeepAgents: () => void;
  onDeleteAgents: () => void;
  onCancel: () => void;
}

// Un groupe qui contient des agents : l'utilisateur choisit leur sort avant la suppression.
export function DeleteGroupConfirm({ count, onKeepAgents, onDeleteAgents, onCancel }: DeleteGroupConfirmProps) {
  const plural = count > 1;
  const message = plural
    ? `Ce groupe contient ${count} agents. Garder les agents les laisse sur le canvas, sans groupe. Supprimer les agents retire aussi leurs cartes et arrête leurs sessions en cours.`
    : `Ce groupe contient 1 agent. Garder l'agent le laisse sur le canvas, sans groupe. Supprimer l'agent retire aussi sa carte et arrête sa session en cours.`;
  return (
    <ConfirmDialog
      title="Supprimer le groupe ?"
      message={message}
      confirmLabel={plural ? "Supprimer les agents" : "Supprimer l'agent"}
      onConfirm={onDeleteAgents}
      secondaryLabel={plural ? "Garder les agents" : "Garder l'agent"}
      onSecondary={onKeepAgents}
      onCancel={onCancel}
    />
  );
}
