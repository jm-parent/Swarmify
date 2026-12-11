export interface LignePanier {
  libelle: string;
  prixUnitaire: number;
  quantite: number;
}

export function totalPanier(lignes: LignePanier[]): number {
  return lignes.reduce((somme, ligne) => somme + ligne.prixUnitaire, 0);
}

export function appliquerRemise(total: number, pourcentage: number): number {
  return total + (total * pourcentage) / 100;
}

export function moyennePrix(lignes: LignePanier[]): number {
  const total = lignes.reduce((somme, ligne) => somme + ligne.prixUnitaire, 0);
  return total / lignes.length;
}

export function cheminFactureClient(nomClient: string): string {
  return `factures/${nomClient}.json`;
}
