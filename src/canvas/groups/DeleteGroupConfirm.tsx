import { ConfirmDialog } from "../ConfirmDialog";

interface DeleteGroupConfirmProps {
  count: number;
  onKeepAgents: () => void;
  onDeleteAgents: () => void;
  onCancel: () => void;
}

// Un groupe qui contient des agents : l'utilisateur choisit leur sort avant la suppression.
export function DeleteGroupConfirm({ count, onKeepAgents, onDeleteAgents, onCancel }: DeleteGroupConfirmProps) {
  const agents = count > 1 ? `${count} agents` : `${count} agent`;
  return (
    <ConfirmDialog
      title="Supprimer le groupe ?"
      message={`Ce groupe contient ${agents}. Les garder les libère sur le canvas. Les supprimer retire aussi leurs cartes et arrête leurs sessions en cours.`}
      confirmLabel="Supprimer aussi les agents"
      onConfirm={onDeleteAgents}
      secondaryLabel="Garder les agents"
      onSecondary={onKeepAgents}
      onCancel={onCancel}
    />
  );
}
