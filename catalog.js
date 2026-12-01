export const categories = ['Tech', 'Maison', 'Accessoires'];
export const deliveryFee = 1500;
export const methods = { delivery: 'Livraison à Ouagadougou', pickup: 'Retrait sur place' };
export const statuses = {
  pending: 'Reçue', confirmed: 'Confirmée', preparing: 'En préparation',
  ready: 'Prête', completed: 'Terminée', canceled: 'Annulée',
};

export const catalog = [
  { id: 'casque', name: 'Casque Horizon', category: 'Tech', price: 24500, stock: 12, image: 'casque.webp', description: 'Casque sans fil vert sauge à coussinets souples, pour la musique et les appels.' },
  { id: 'gourde', name: 'Gourde Tempo', category: 'Accessoires', price: 8500, stock: 18, image: 'gourde.webp', description: 'Gourde isotherme orange avec poignée, facile à emporter en déplacement.' },
  { id: 'sac', name: 'Sac Traversée', category: 'Accessoires', price: 18000, stock: 9, image: 'sac.webp', description: 'Sac à dos bleu en toile, avec une poche extérieure et un compartiment pour le quotidien.' },
  { id: 'enceinte', name: 'Enceinte Onde', category: 'Tech', price: 19500, stock: 10, image: 'enceinte.webp', description: 'Enceinte Bluetooth compacte, conçue pour écouter la musique à la maison ou en déplacement.' },
  { id: 'lampe', name: 'Lampe Halo', category: 'Maison', price: 16500, stock: 8, image: 'lampe.webp', description: 'Lampe de table sans fil, avec un abat-jour arrondi et une lumière chaude.' },
  { id: 'carnet', name: 'Carnet Latitude', category: 'Maison', price: 4500, stock: 26, image: 'carnet.webp', description: 'Carnet à couverture rigide couleur sable, accompagné d’un stylo sombre.' },
];
