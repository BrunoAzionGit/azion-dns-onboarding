// Etapa 1 do deploy: `azion deploy` publica a SPA com o preset react padrão
// (dist/ no Storage, regras de assets estáticos e fallback para index.html).
// A Function do proxy em /api/* é a etapa 2: `npm run deploy:proxy` (ver scripts/deploy-proxy.mjs).
export default {
  build: {
    preset: 'react',
  },
};
