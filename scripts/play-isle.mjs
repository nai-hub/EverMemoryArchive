import { gameCLI, playGame } from './play-harbor.mjs';

export const playIsle = options => playGame({...options, isle:true});

if (import.meta.main) await gameCLI(true);
