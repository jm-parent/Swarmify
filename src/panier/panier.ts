export interface LignePanier {
  libelle: string;
  prixUnitaire: number;
  quantite: number;
}

export function totalPanier(lignes: LignePanier[]): number {
  return lignes.reduce((somme, ligne) => somme + ligne.prixUnitaire * ligne.quantite, 0);
}

export function appliquerRemise(total: number, pourcentage: number): number {
  if (pourcentage < 0 || pourcentage > 100) {
    throw new RangeError(`Remise hors bornes : ${pourcentage} (attendu entre 0 et 100)`);
  }
  const remise = total - (total * pourcentage) / 100;
  return Math.round(remise * 100) / 100;
}

export function moyennePrix(lignes: LignePanier[]): number {
  if (lignes.length === 0) {
    throw new RangeError("moyennePrix : liste de lignes vide");
  }
  const total = lignes.reduce((somme, ligne) => somme + ligne.prixUnitaire, 0);
  return total / lignes.length;
}

export function cheminFactureClient(nomClient: string): string {
  if (!/^[\w-]+$/.test(nomClient)) {
    throw new Error(`Nom client invalide : ${nomClient}`);
  }
  return `factures/${nomClient}.json`;
}
