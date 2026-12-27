# Eficaz Ads Intelligence

Portal de gestão de tráfego pago (Meta) da Óptica Eficaz. Hospedado na Vercel (projeto `eficaz-ads-intelligence`, região gru1).

- `public/`: telas (HTML, CSS e JavaScript puro).
- `api/`: funções serverless da Vercel (`index.js`, `acoes.js`, `conexoes.js`).
- `lib/`: integração com a Meta, métricas, Gestor IA por regras, armazenamento (Vercel Blob), cópias de segurança.

Segredos ficam só nas variáveis de ambiente da Vercel. Nunca coloque tokens ou chaves neste repositório.
