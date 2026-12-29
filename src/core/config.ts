/**
 * Identifiant de l'application Azure de Basalt, commun à tous les joueurs.
 * Ce n'est pas un secret. Il doit appartenir à Basalt et être approuvé par Mojang :
 * voir « Activer la connexion Microsoft » dans le README.
 */
const BUILT_IN = ''
export const CLIENT_ID = process.env.BASALT_CLIENT_ID || BUILT_IN
