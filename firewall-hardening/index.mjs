// Entrada da Function na Azion (preset javascript).
import { handleRequest } from './src/handler.mjs';
export default {
  // O runtime recusa handler que não seja async.
  async fetch(request) { return handleRequest(request); },
};
