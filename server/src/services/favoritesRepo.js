import { repos } from '../data/index.js';

export const listFavorites = (clientId) => repos.listFavorites(clientId);
export const addFavorite = (clientId, contentId) => repos.addFavorite(clientId, contentId);
export const removeFavorite = (clientId, contentId) => repos.removeFavorite(clientId, contentId);
export const mergeFavorites = (clientId, items) => repos.mergeFavorites(clientId, items);
