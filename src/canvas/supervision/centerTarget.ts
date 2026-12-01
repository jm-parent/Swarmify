import type { XYPosition } from "@xyflow/react";

// Taille d'une carte agent à sa création (createCard dans boardStore.ts), pour une carte pas encore mesurée.
const DEFAULT_AGENT_SIZE = { width: 560, height: 380 };

export interface CenterableNode {
  // Position absolue : une carte dans un groupe a une position relative à son parent.
  position: XYPosition;
  measured?: { width?: number; height?: number };
  width?: number;
  height?: number;
}

export function centerTarget(node: CenterableNode): XYPosition {
  const width = node.measured?.width ?? node.width ?? DEFAULT_AGENT_SIZE.width;
  const height = node.measured?.height ?? node.height ?? DEFAULT_AGENT_SIZE.height;
  return { x: node.position.x + width / 2, y: node.position.y + height / 2 };
}
