export interface LignePanier {
  libelle: string;
  prixUnitaire: number;
  quantite: number;
}

function validerLigne(ligne: LignePanier): void {
  if (!Number.isFinite(ligne.prixUnitaire) || ligne.prixUnitaire < 0) {
    throw new Error("prix unitaire invalide");
  }
  if (!Number.isInteger(ligne.quantite) || ligne.quantite <= 0) {
    throw new Error("quantité invalide");
  }
}

export function totalPanier(lignes: LignePanier[]): number {
  return lignes.reduce((somme, ligne) => {
    validerLigne(ligne);
    return somme + ligne.prixUnitaire * ligne.quantite;
  }, 0);
}

export function appliquerRemise(total: number, pourcentage: number): number {
  if (!Number.isFinite(total) || total < 0) {
    throw new Error("total invalide");
  }
  if (!Number.isFinite(pourcentage) || pourcentage < 0 || pourcentage > 100) {
    throw new Error("remise hors bornes");
  }
  return total - (total * pourcentage) / 100;
}

export function moyennePrix(lignes: LignePanier[]): number {
  if (lignes.length === 0) {
    throw new Error("panier vide");
  }
  const total = lignes.reduce((somme, ligne) => {
    validerLigne(ligne);
    return somme + ligne.prixUnitaire;
  }, 0);
  return total / lignes.length;
}

export function cheminFactureClient(nomClient: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(nomClient)) {
    throw new Error("nom client invalide");
  }
  return `factures/${nomClient}.json`;
}
