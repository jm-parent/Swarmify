export interface LignePanier {
  libelle: string;
  prixUnitaire: number;
  quantite: number;
}

export function totalPanier(lignes: LignePanier[]): number {
  return lignes.reduce((somme, ligne) => somme + ligne.prixUnitaire * ligne.quantite, 0);
}

export function appliquerRemise(total: number, pourcentage: number): number {
  if (pourcentage < 0 || pourcentage > 100) throw new Error("remise hors bornes");
  return total - (total * pourcentage) / 100;
}

export function moyennePrix(lignes: LignePanier[]): number {
  if (lignes.length === 0) throw new Error("panier vide");
  const total = lignes.reduce((somme, ligne) => somme + ligne.prixUnitaire, 0);
  return total / lignes.length;
}

export function cheminFactureClient(nomClient: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(nomClient)) throw new Error("nom client invalide");
  return `factures/${nomClient}.json`;
}
