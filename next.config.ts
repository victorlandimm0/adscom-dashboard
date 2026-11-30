import { networkInterfaces } from "node:os";
import type { NextConfig } from "next";

// Somente `next dev`: o Next bloqueia recursos de desenvolvimento (/_next, HMR) para hosts que não sejam localhost.
// Para testar no celular pela rede local, libera apenas os IPv4 PRIVADOS desta própria máquina (lidos ao iniciar o dev;
// acompanham mudanças de DHCP após reiniciar a prévia). Nenhum host externo é liberado. Não afeta o build de produção.
const privateIpv4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const lanHosts = Object.values(networkInterfaces()).flat()
  .filter((address) => address?.family === "IPv4" && !address.internal && privateIpv4.test(address.address))
  .map((address) => address!.address);

const nextConfig: NextConfig = {
  // Preserva as instruções do projeto sem alterações automáticas em AGENTS.md.
  agentRules: false,
  allowedDevOrigins: lanHosts,
  // Server Actions no limite padrão (1 MB). O upload de identidade usa rota própria com teto próprio (M2.0).
  // M3.3: fontes do menu público com nome versionado pelo conteúdo => cache imutável. Somente esses arquivos públicos
  // (dados não sensíveis); páginas e imagens de identidade mantêm no-store / no-cache (revogação imediata).
  async headers() {
    return [{ source: "/fonts/menu/:file([a-z-]+\\.[0-9a-f]{12}\\.woff2)",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    // 08F.4: script da barra P3/paineis, nomeado pelo conteudo (scripts/build-menu-extras.mjs) => imutavel.
    { source: "/menu/:file(extras\\.[0-9a-f]{12}\\.js)",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }];
  },
};

export default nextConfig;
