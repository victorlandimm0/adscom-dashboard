import { createHash, randomBytes } from "node:crypto";
import { isPublicCode, type PublicIdentityImage, type PublicMenu, type PublicMenuButton, type ResolverDecision } from "./public-resolver.ts";
import { googleReviewLabel } from "./google-review.ts";
import { menuExtrasScript } from "./public-extras/manifest.ts";
import { isExtrasHtml, type ExtrasHtml } from "./public-extras/safe-html.ts";
import { menuAccentCss } from "./place-color.ts";

// Respostas publicas do resolver (H3/H4/H5). Nunca definem cookies; paginas de erro nunca repetem o codigo publico,
// o destino, motivos ou dados internos. GET e HEAD tem o mesmo status e cabecalhos.

const style = "body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f8fafc;color:#0f172a}"
  + "main{max-width:32rem;margin:0 auto;padding:4rem 1.25rem}h1{font-size:1.5rem;margin:0 0 .75rem}"
  + "p{margin:0;line-height:1.6;color:#475569}";
const sha256Source = (css: string) => `'sha256-${createHash("sha256").update(css, "utf8").digest("base64")}'`;
// CSP restritiva: nada externo, nenhum script; somente o estilo inline exato (hash).
export const unavailableCsp = `default-src 'none'; style-src ${sha256Source(style)}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

function page(title: string, message: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta name="robots" content="noindex, nofollow"><title>${title}</title><style>${style}</style></head>`
    + `<body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
}

// Corpos FIXOS: o 404 e identico para qualquer caso (inexistente, malformado, indisponivel, bloqueado...).
export const unavailableBody = page("Placa indisponível", "Este endereço não está disponível no momento.");
export const temporaryErrorBody = page("Serviço temporariamente indisponível", "Não foi possível concluir o acesso agora. Tente novamente em instantes.");

// ===== Pagina do Menu Digital Inteligente: direcao "Chegada" (aprovada em 23/11/2026; substitui o Bento v5) =====
// Palco: a capa de ponta a ponta, presa ao topo (sem capa, aurora de marca); a FOLHA do menu sobe por cima, com a foto
// de perfil encaixada na borda. Tres niveis: acao-heroi (1o botao; o Google quando publicado), ate 4 atalhos em grade e
// o restante em lista. Chegada (foto que se abre a partir da base, folha que pousa, acoes em onda) e cabecalho compacto
// guiado pela rolagem: somente CSS, desligados com prefers-reduced-motion. Temas fixados pela PUBLICACAO. CSS fixo
// (hash constante) + bloco de enquadramento GERADO POR RESPOSTA (hash na CSP); nunca `style=""` nem 'unsafe-inline'.
// Imagens e fontes so da propria origem (img-src/font-src 'self'). Areas seguras respeitadas. Acento: Cobalt ate a
// "cor do lugar" (etapa 4 da direcao).
const latin = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,"
  + "U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const latinExt = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,"
  + "U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF";
// Sora e Plus Jakarta Sans auto-hospedadas (public/fonts/menu, OFL 1.1), arquivos variaveis por subconjunto.
// M3.3: nomes versionados pelo conteudo (12 hex do sha256) => cache imutavel no navegador (next.config.ts).
const fontFace = (family: string, latinExtFile: string, latinFile: string, weights: string) =>
  `@font-face{font-family:"${family}";font-style:normal;font-weight:${weights};font-display:swap;`
  + `src:url(/fonts/menu/${latinExtFile}.woff2) format("woff2");unicode-range:${latinExt}}`
  + `@font-face{font-family:"${family}";font-style:normal;font-weight:${weights};font-display:swap;`
  + `src:url(/fonts/menu/${latinFile}.woff2) format("woff2");unicode-range:${latin}}`;

const menuStyle = fontFace("Sora", "sora-latin-ext.8d9b4a4136bf", "sora-latin.3902474d3ece", "100 800")
  + fontFace("Plus Jakarta Sans", "plus-jakarta-sans-latin-ext.0303e02b53b0", "plus-jakarta-sans-latin.cd8db90cd950", "200 800")
  // M3.3: fallback local com metricas ajustadas (valores do next/font) durante o carregamento: menos deslocamento no swap.
  + '@font-face{font-family:"Sora Fallback";src:local("Arial");ascent-override:85.29%;descent-override:25.5%;line-gap-override:0%;size-adjust:113.73%}'
  + '@font-face{font-family:"Plus Jakarta Sans Fallback";src:local("Arial");ascent-override:98.88%;descent-override:21.15%;line-gap-override:0%;size-adjust:104.98%}'
  + "*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}"
  + "body{--font-d:\"Sora\",\"Sora Fallback\",\"Segoe UI\",system-ui,-apple-system,Roboto,sans-serif;"
  + "--font-b:\"Plus Jakarta Sans\",\"Plus Jakarta Sans Fallback\",\"Segoe UI\",system-ui,-apple-system,Roboto,sans-serif;--ease:cubic-bezier(.2,.7,.2,1);"
  + "--spring:cubic-bezier(.34,1.4,.5,1);margin:0;min-height:100vh;min-height:100dvh;overflow-x:clip;background:var(--bg);color:var(--ink);font:400 1rem/1.5 var(--font-b);"
  + "-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}"
  // Direcao "Chegada" (aprovada em 23/11/2026). Fundo da pagina = cor da folha (a area abaixo dela some).
  // Acento: Cobalt da ADSCOM ate existir a "cor do lugar" (etapa 4).
  + ".light{--bg:#F7F7F4;--card:#FFFFFF;--line:rgb(3 4 7/.09);--line-strong:rgb(3 4 7/.28);--tile:#ECECE8;--ink:#030407;--muted:#5C5E63;"
  + "--accent:#1558C9;--on-accent:#FFFFFF;--accent-ink:#1558C9;--focus:#1558C9;color-scheme:light}"
  + ".dark{--bg:#030407;--card:#161921;--line:rgb(245 245 242/.09);--line-strong:rgb(245 245 242/.30);--tile:#1C1F26;--ink:#F5F5F2;--muted:#A6A8AD;"
  + "--accent:#1558C9;--on-accent:#FFFFFF;--accent-ink:#8DB0F2;--focus:#8DB0F2;color-scheme:dark}"
  + ":focus-visible{outline:3px solid var(--focus);outline-offset:3px}svg{flex:none}"
  // Paleta ADSCOM nos detalhes (pedido do usuario em 25/11/2026): Acid Lime so em toques pontuais.
  + "::selection{background:#D4FF24;color:#030407}"
  + "main{position:relative;max-width:30rem;min-height:100vh;min-height:100dvh;margin:0 auto}"
  // Palco: a foto de ponta a ponta, presa ao topo; a folha sobe por cima ao rolar.
  + ".palco{position:sticky;top:0;z-index:0;height:24rem;height:min(26rem,max(15rem,60svh));overflow:hidden;background:#14161C}"
  + ".palco>img{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover}"
  + '.palco::after{content:"";position:absolute;inset:0;pointer-events:none;'
  + "background:linear-gradient(180deg,rgb(3 4 7/.45),transparent calc(18% + env(safe-area-inset-top)),transparent 62%,rgb(3 4 7/.5))}"
  // Sem capa: aurora na cor do lugar (Cobalt da ADSCOM quando nao ha cor marcante).
  + ".palco.vazio{height:16rem;height:min(17rem,max(12rem,40svh));background:radial-gradient(90% 70% at 85% 5%,var(--accent) 0,transparent 62%),"
  + "radial-gradient(70% 60% at 0% 100%,color-mix(in srgb,var(--accent-ink) 30%,transparent),transparent 60%),#0B0D12}"
  + ".light .palco.vazio{background:radial-gradient(90% 70% at 85% 5%,color-mix(in srgb,var(--accent) 75%,transparent) 0,transparent 62%),"
  + "radial-gradient(70% 60% at 0% 100%,color-mix(in srgb,var(--accent) 28%,transparent),transparent 60%),color-mix(in srgb,var(--accent) 12%,#F7F7F4)}"
  + ".palco.vazio::after{display:none}"
  // Folha: o menu pousado sobre a foto, com o rastro de luz do toque no topo.
  + ".folha{position:relative;z-index:1;margin-top:-4.5rem;min-height:calc(100dvh - 11rem);background:var(--bg);border-radius:1.75rem 1.75rem 0 0;"
  + "padding:0 max(1rem,env(safe-area-inset-right)) calc(1.5rem + env(safe-area-inset-bottom)) max(1rem,env(safe-area-inset-left));"
  + "box-shadow:0 -18px 40px -26px rgb(3 4 7/.55);display:flex;flex-direction:column}"
  + '.folha::before{content:"";position:absolute;top:0;left:50%;width:40%;height:2px;transform:translateX(-50%);border-radius:2px;'
  + "background:linear-gradient(90deg,transparent,var(--accent-ink),transparent)}"
  // Identidade: foto de perfil encaixada na borda entre a foto e a folha.
  + ".face{flex:none;width:5.5rem;height:5.5rem;margin-top:-2.75rem;border-radius:1.5rem;overflow:hidden;border:3px solid var(--bg);"
  + "background:#F5F5F2;color:#030407;display:grid;place-items:center;font:700 2.125rem/1 var(--font-d);box-shadow:0 12px 26px -12px rgb(3 4 7/.6)}"
  + ".face>img{width:100%;height:100%;display:block;object-fit:cover}"
  + "h1{margin:.875rem 0 0;font:800 2.125rem/.98 var(--font-d);letter-spacing:-.05em;overflow-wrap:anywhere;text-wrap:balance}"
  + ".desc{margin:.5rem 0 0;color:var(--muted);font-size:.9375rem;line-height:1.45;overflow-wrap:anywhere;text-wrap:pretty}"
  // Tres niveis: acao-heroi (1o botao), atalhos em grade (ate 4) e o restante em lista.
  + ".links{list-style:none;margin:1.25rem 0 0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem}"
  + ".links li{min-width:0}.links .heroi,.links .item{grid-column:1/-1}"
  + ".links .atalho.so{grid-column:1/-1}"
  + ".tile{position:relative;display:flex;gap:.875rem;height:100%;color:var(--ink);text-decoration:none;font-weight:600;line-height:1.25;"
  + "touch-action:manipulation;transition:transform .16s var(--ease),border-color .16s ease,background-color .16s ease}"
  + ".tile:active{transform:scale(.97)}"
  + ".ico{display:grid;place-items:center;width:2.5rem;height:2.5rem;border-radius:.875rem;color:var(--accent-ink);"
  + "background:color-mix(in srgb,var(--accent-ink) 14%,transparent)}"
  + ".label{min-width:0;overflow-wrap:anywhere;hyphens:auto}"
  + ".go{display:grid;place-items:center;width:2rem;height:2rem;margin-left:auto;color:var(--muted);flex:none}"
  + ".heroi .tile{align-items:center;padding:.875rem .875rem .875rem 1rem;min-height:4.75rem;border-radius:1.375rem;background:var(--accent);color:var(--on-accent);"
  + "font:700 1.0625rem/1.2 var(--font-d);letter-spacing:-.02em;overflow:hidden;isolation:isolate}"
  + ".heroi .ico{width:2.75rem;height:2.75rem;background:var(--on-accent);color:var(--accent)}"
  + ".heroi .go{border-radius:50%;color:var(--on-accent);background:color-mix(in srgb,var(--on-accent) 16%,transparent)}"
  + ".heroi .stars{display:flex;gap:2px;margin-top:.3rem}.heroi .stars svg{width:.875rem;height:.875rem}"
  + '.heroi .tile::after{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;transform:translateX(-120%);'
  + "background:linear-gradient(105deg,transparent 30%,rgb(255 255 255/.32) 50%,transparent 70%)}"
  + ".atalho .tile{flex-direction:column;justify-content:space-between;gap:.75rem;min-height:6rem;padding:.875rem;border-radius:1.25rem;background:var(--card);border:1px solid var(--line)}"
  + ".atalho .tile .go{display:none}.atalho .tile:is(.toca,:focus-visible){border-color:color-mix(in srgb,var(--accent-ink) 55%,transparent)}"
  + ".item .tile{align-items:center;padding:.75rem .875rem;background:var(--card);border:1px solid var(--line);border-top-width:0;border-radius:0}"
  + ".item.ini .tile{border-top-width:1px;border-radius:1.25rem 1.25rem 0 0}.item.fim .tile{border-radius:0 0 1.25rem 1.25rem}"
  + ".item.ini.fim .tile{border-radius:1.25rem}.links .item{margin-top:-.5rem}.links .item.ini{margin-top:0}"
  + ".item .ico{width:2.125rem;height:2.125rem;border-radius:.75rem}.item .tile.toca{background:var(--tile)}"
  + "@media (max-width:15rem){.links{grid-template-columns:1fr}.links .atalho{grid-column:1/-1}}"
  + "footer{margin-top:auto;padding-top:2.25rem;display:flex;align-items:center;justify-content:center;gap:.5rem;color:var(--muted);font-size:.75rem}"
  + "footer svg{width:1.125rem;height:.875rem;color:var(--ink)}footer b{color:var(--ink);font-weight:700;letter-spacing:.02em}"
  + "@media (max-width:22.5rem){h1{font-size:1.875rem}.atalho .tile{padding:.75rem;font-size:.875rem}.heroi .tile{font-size:1rem}}"
  // Cabecalho compacto: surge quando a foto sai de cena (animacao guiada pela rolagem; sem suporte, fica oculto).
  + ".topo{position:fixed;top:0;left:0;right:0;z-index:3;display:flex;align-items:center;gap:.5rem;pointer-events:none;opacity:0;"
  + "padding:calc(.625rem + env(safe-area-inset-top)) max(1rem,env(safe-area-inset-right)) .625rem max(1rem,env(safe-area-inset-left));"
  + "background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);"
  + "border-bottom:1px solid var(--line);font:700 .9375rem/1.2 var(--font-d);letter-spacing:-.02em}"
  + ".topo .ft{width:1.75rem;height:1.75rem;border-radius:.5rem;overflow:hidden;background:#F5F5F2;color:#030407;display:grid;place-items:center;font-size:.8125rem;flex:none}"
  + ".topo .ft img{width:100%;height:100%;object-fit:cover;display:block}.topo span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
  + "@supports (animation-timeline:scroll()){.topo{animation:topo linear both;animation-timeline:scroll(root);animation-range:12rem 17rem}"
  + ".palco>img{animation:recua linear both;animation-timeline:scroll(root);animation-range:0 20rem}}"
  + "@keyframes topo{from{opacity:0;transform:translateY(-.5rem)}to{opacity:1;transform:none}}"
  + "@keyframes recua{to{scale:1.1;filter:brightness(.5) saturate(.85)}}"
  // Chegada: a foto se abre a partir da base (onde o celular tocou a placa), a folha pousa e as acoes sobem em onda.
  + ".palco{animation:revela .9s var(--ease) both}.folha{animation:pousa .7s .2s var(--ease) both}.face{animation:assenta .6s .4s var(--spring) both}"
  + "h1,.desc{animation:sobe .55s .48s var(--ease) both}.desc{animation-delay:.54s}"
  + ".links li{animation:sobe .5s .6s var(--ease) both}.links li:nth-child(2){animation-delay:.65s}.links li:nth-child(3){animation-delay:.7s}"
  + ".links li:nth-child(4){animation-delay:.75s}.links li:nth-child(5){animation-delay:.8s}.links li:nth-child(n+6){animation-delay:.85s}"
  + ".heroi .tile::after{animation:brilho 1.1s 1.25s ease both}"
  + "@keyframes revela{from{clip-path:circle(0% at 50% 110%)}to{clip-path:circle(150% at 50% 110%)}}"
  + "@keyframes pousa{from{transform:translateY(3rem);opacity:0}to{transform:none;opacity:1}}"
  + "@keyframes assenta{from{transform:translateY(.75rem) scale(.85);opacity:0}to{transform:none;opacity:1}}"
  + "@keyframes sobe{from{transform:translateY(.75rem);opacity:0}to{transform:none;opacity:1}}"
  + "@keyframes brilho{to{transform:translateX(120%)}}"
  // ===== Etapa 2 ("Chegada"): microinteracoes somente em CSS (transform/opacity; desligadas com reduced-motion) =====
  // Toque: o bloco afunda levemente e volta (sem repique).
  + ".tile{transition:transform .25s var(--ease),border-color .2s ease,background-color .2s ease,box-shadow .25s ease}"
  + ".tile:active{transform:scale(.98);transition-duration:.1s}"
  + ".ico,.go{transition:transform .25s var(--ease),background-color .2s ease}"
  + ".tile:is(.toca,:focus-visible) .go{transform:translate(2px,-2px)}"
  + ".atalho .tile.toca .ico,.item .tile.toca .ico{background:color-mix(in srgb,var(--accent-ink) 20%,transparent)}"
  // Gesto do icone (toque e mouse): uma elevacao discreta, igual para todos os tipos.
  + ".tile:is(:active,.toca) .ico svg{animation:leve .4s var(--ease)}"
  + "@keyframes leve{40%{transform:translateY(-2px)}}"
  // Acao-heroi: borda de luz que percorre o contorno SOMENTE no foco do teclado e no mouse (nada se move sozinho).
  + "@property --ang{syntax:\"<angle>\";inherits:false;initial-value:0deg}"
  + '.heroi .tile::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.5px;pointer-events:none;z-index:1;opacity:0;'
  + "background:conic-gradient(from var(--ang),transparent 0 66%,rgb(255 255 255/.95) 80%,transparent 92%);"
  + "-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude}"
  + ".heroi .tile:focus-visible::before{opacity:1;animation:giro 3s linear infinite}"
  + "@keyframes giro{from{--ang:0deg}to{--ang:360deg}}"
  + ".heroi .tile{box-shadow:0 12px 28px -22px var(--accent)}"
  // "Avaliar no Google" no Acid Lime da paleta ADSCOM (pedido do usuario em 25/11/2026), em qualquer cor de menu e tema:
  // as variaveis do bloco sao redefinidas so nele (texto, icone e seta em Midnight Black, 17:1).
  + ".heroi .tile[data-tipo=GOOGLE_REVIEW]{--accent:#D4FF24;--on-accent:#030407}"
  + ".heroi .tile[data-tipo=GOOGLE_REVIEW] .ico{background:#030407;color:#D4FF24}"
  // Estrelas do Google: preenchem ao tocar, no foco e no mouse (sem animacao automatica).
  + ".heroi .stars svg{transition:fill .2s ease}"
  + ".heroi .tile:is(:active,.toca,:focus-visible) .stars svg{fill:currentColor}"
  // ===== Etapa 3 ("Chegada"): resposta ao TOQUE (classe .toca e onda posta pelo script proprio, presente em todos os menus) =====
  // Mouse: os mesmos efeitos no hover, somente em aparelhos que tem hover de verdade (no celular o hover "grudaria").
  + "@media (hover:hover) and (pointer:fine){.atalho .tile:hover{border-color:color-mix(in srgb,var(--accent-ink) 55%,transparent)}"
  + ".item .tile:hover{background:var(--tile)}.tile:hover .go{transform:translate(2px,-2px)}.tile:hover .ico svg{animation:leve .4s var(--ease)}"
  + ".atalho .tile:hover .ico,.item .tile:hover .ico{background:color-mix(in srgb,var(--accent-ink) 20%,transparent)}"
  + ".heroi .tile:hover::before{opacity:1;animation:giro 3s linear infinite}.heroi .tile:hover .stars svg{fill:currentColor}}"
  // Selos circulares MONOCROMATICOS (pedido do usuario em 25/11/2026, referencia de icones sociais): TODOS os icones
  // dos atalhos e da lista viram circulo preto com simbolo branco no tema claro e o inverso no escuro, para as logos
  // das plataformas nao destoarem dos demais. O selo nao muda no hover/toque (o gesto e so a elevacao do simbolo).
  // A acao-heroi mantem a cor do lugar, tambem em circulo. Logos: o simbolo ocupa o circulo inteiro ("f" cortado).
  + ".light{--selo:#030407;--selo-ink:#FFFFFF}.dark{--selo:#F5F5F2;--selo-ink:#030407}"
  + ".tile .ico{border-radius:50%;overflow:hidden}"
  + ".atalho .tile .ico,.item .tile .ico,.atalho .tile:is(:hover,.toca) .ico,.item .tile:is(:hover,.toca) .ico{background:var(--selo);color:var(--selo-ink)}"
  + ".atalho .ico svg,.item .ico svg{width:55%;height:55%}"
  + ".tile[data-marca] .ico svg{width:100%;height:100%;display:block}"
  // Onda nascendo no ponto exato do toque (posicao por variaveis CSS definidas via CSSOM; nunca style="" no HTML).
  + ".atalho .tile,.item .tile{overflow:hidden;isolation:isolate}"
  + ".onda-toque{position:absolute;left:var(--x);top:var(--y);width:var(--s);height:var(--s);border-radius:50%;pointer-events:none;z-index:-1;"
  + "background:color-mix(in srgb,var(--accent-ink) 14%,transparent);transform:translate(-50%,-50%) scale(0);animation:toque .55s var(--ease) forwards}"
  + ".heroi .onda-toque{background:rgb(255 255 255/.2)}"
  + "@keyframes toque{70%{opacity:.85}to{transform:translate(-50%,-50%) scale(1);opacity:0}}"
  // Saida: ao seguir um link, a folha recua de leve (a navegacao NAO e atrasada); desfeito ao voltar (pageshow).
  + ".saindo .folha{transform:scale(.985);opacity:.7;transition:transform .25s var(--ease),opacity .25s ease}"
  // Desktop e celular na horizontal largo: foto fixa a esquerda, folha a direita.
  + "@media (min-width:64rem){main{max-width:72rem;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);gap:2rem;align-items:start;padding:2rem}"
  + ".palco,.palco.vazio{top:2rem;height:calc(100dvh - 4rem);border-radius:2rem}.folha{margin-top:0;min-height:0;border-radius:2rem;padding:0 2rem 2rem;"
  + "box-shadow:none;border:1px solid var(--line)}.folha::before{display:none}.face{margin-top:2rem;width:7rem;height:7rem;border-radius:1.875rem;font-size:2.75rem}"
  + "h1{font-size:3rem}.topo{display:none}}"
  + "@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}";

const svg = (paths: string, size = 22) => `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" `
  + `stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const icons: Record<PublicMenuButton["type"], string> = {
  GOOGLE_REVIEW: '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M12.48 10.92v3.28h7.84'
    + 'c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347'
    + 'l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667'
    + ' 0-.76-.053-1.467-.173-2.053H12.48z"/></svg>',
  WEBSITE: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  SCHEDULING: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/>'),
  FOOD_MENU: svg('<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2.5 2-2.5 6 0 8v10"/>'),
};
const arrow = svg('<path d="M7 17L17 7M9 7h8v8"/>', 18);
// Estrelas em contorno do convite do Google (sem prometer nota).
const stars = svg('<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z"/>', 14).repeat(5);
// Etapa 2 da direcao "Chegada": identidade reconhecivel da plataforma de destino, SOMENTE na apresentacao. O tipo
// continua o publicado (WEBSITE); o icone e a cor vem do host do link ja validado pelo banco. Nenhum tipo novo.
export type MenuBrand = "whatsapp" | "instagram" | "facebook" | "tiktok" | "youtube" | "linkedin" | "maps";
const brandHosts: [MenuBrand, string[]][] = [
  ["whatsapp", ["wa.me", "whatsapp.com"]],
  ["instagram", ["instagram.com", "instagr.am"]],
  ["facebook", ["facebook.com", "fb.com", "fb.me"]],
  ["tiktok", ["tiktok.com"]],
  ["youtube", ["youtube.com", "youtu.be"]],
  ["linkedin", ["linkedin.com"]],
  ["maps", ["maps.app.goo.gl", "maps.google.com"]],
];
export function menuBrandOf(url: string): MenuBrand | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if ((host === "google.com" || host.endsWith(".google.com")) && parsed.pathname.startsWith("/maps")) return "maps";
  for (const [brand, hosts] of brandHosts) if (hosts.some(h => host === h || host.endsWith(`.${h}`))) return brand;
  return null;
}
// Simbolos desenhados para o selo circular (viewBox = o proprio circulo; o simbolo ocupa ~55%), no espirito da
// referencia: traco FINO para Instagram, TikTok, WhatsApp e Maps; forma solida para Facebook, YouTube e LinkedIn.
const selo = (body: string) => `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" `
  + `stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const solid = (d: string, rule = "") => `<path fill="currentColor" stroke="none"${rule ? ` fill-rule="${rule}"` : ""} d="${d}"/>`;
const brandIcons: Record<MenuBrand, string> = {
  instagram: selo('<rect x="5.6" y="5.6" width="12.8" height="12.8" rx="3.7"/><circle cx="12" cy="12" r="3.05"/>'
    + '<circle cx="15.55" cy="8.45" r=".8" fill="currentColor" stroke="none"/>'),
  facebook: selo(solid("M13.45 24v-11.3h2.45l.4-2.75h-2.85V8.3c0-.8.25-1.35 1.4-1.35h1.55V4.5c-.27-.04-1.2-.12-2.27-.12-2.25 0-3.78 1.37-3.78 3.88v1.69H7.9v2.75h2.45V24z")),
  tiktok: selo('<path d="M12.3 5.3h2.35c.25 1.85 1.45 3.05 3.15 3.2v2.25a5.4 5.4 0 0 1-3.15-1.05v4.75a3.95 3.95 0 1 1-3.95-3.95c.15 0 .3 0 .45.02v2.3'
    + 'a1.7 1.7 0 1 0 1.15 1.62z"/>'),
  youtube: selo(solid("M8 7.3h8a3 3 0 0 1 3 3v3.4a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-3.4a3 3 0 0 1 3-3zM10.55 9.75v4.5l3.9-2.25z", "evenodd")),
  linkedin: selo('<circle cx="8.3" cy="7.55" r="1.3" fill="currentColor" stroke="none"/>'
    + solid("M7.2 9.85h2.2v7.3H7.2zM11.2 9.85h2.1v1c.45-.75 1.35-1.2 2.45-1.2 2 0 2.85 1.25 2.85 3.35v4.15h-2.2v-3.75c0-1-.35-1.65-1.25-1.65-.95 0-1.75.65-1.75 1.75v3.65h-2.2z")),
  whatsapp: selo('<path d="M7.25 15.35A6.05 6.05 0 1 1 9.3 17.3l-2.95.8z"/>'
    + solid("M10.15 9.3c.17-.13.42-.1.53.1l.56.97c.1.16.07.36-.07.49l-.35.31c.36.78.92 1.34 1.7 1.7l.31-.35c.13-.14.33-.17.49-.07l.97.56c.2.11.23.36.1.53-.4.5-.99.73-1.62.52-1.5-.53-2.68-1.7-3.2-3.2-.22-.63.02-1.22.52-1.62z")),
  maps: selo('<path d="M12 18.6s-4.6-4.75-4.6-8.25a4.6 4.6 0 1 1 9.2 0c0 3.5-4.6 8.25-4.6 8.25z"/><circle cx="12" cy="10.3" r="1.75"/>'),
};
// Marca ADSCOM do rodape (degraus com o ponto Acid Lime), decorativa.
const steps = '<svg viewBox="0 0 300 240" aria-hidden="true" focusable="false"><rect x="0" y="140" width="72" height="100" rx="36" fill="currentColor" '
  + 'fill-opacity=".3"/><rect x="114" y="70" width="72" height="170" rx="36" fill="currentColor" fill-opacity=".55"/>'
  + '<rect x="228" y="0" width="72" height="240" rx="36" fill="currentColor"/><circle cx="264" cy="36" r="14" fill="#D4FF24"/></svg>';

// Escape de TEXTO e de ATRIBUTO (aspas incluidas). Textos ja sao validados no banco; o escape e a segunda barreira.
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);
}

// Fallback sem foto (publicacao antiga): primeiro grafema do nome (emoji/acento combinado inteiros), em maiusculas.
export function menuInitial(name: string): string {
  const first = new Intl.Segmenter("pt-BR", { granularity: "grapheme" }).segment(name)[Symbol.iterator]().next().value?.segment ?? "";
  return first.toLocaleUpperCase("pt-BR");
}

// ===== Conteudo da pagina =====
export type PageFraming = PublicIdentityImage["framing"];
export type PageImage = { src: string; framing: PageFraming };
// profile null = inicial do nome; cover null = faixa tonal (capa ausente ou oculta).
export type PageIdentity = { profile: PageImage | null; cover: PageImage | null };
// accent (etapa 4): trio da cor do menu congelado na publicacao (na previa, o do rascunho). Nada e recalculado aqui.
export type MenuPageContent = Omit<PublicMenu, "identity"> & { identity: PageIdentity | null };
export type MenuPage = { html: string; csp: string };

// Somente DUAS origens de imagem sao aceitas, ambas na propria aplicacao:
// - publica: a rota do M3.1 da placa (publicacao vigente, autorizada a cada pedido);
// - previa: a rota AUTENTICADA do rascunho (M2.0). Qualquer outro valor e descartado (fallback), nunca renderizado.
const publicImagePattern = /^\/p\/([A-Za-z0-9_-]{22})\/imagem\/(perfil|capa)-[0-9a-f]{16}\.webp$/;
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const draftImagePattern = new RegExp(`^/app/nfc/menus/${uuid}/identidade/${uuid}$`);
function acceptedSrc(src: unknown, part: "perfil" | "capa"): src is string {
  if (typeof src !== "string") return false;
  const match = publicImagePattern.exec(src);
  if (match) return isPublicCode(match[1]) && match[2] === part;
  return draftImagePattern.test(src);
}

export function publicImagePath(code: string, part: "perfil" | "capa", version: string): string {
  return `/p/${code}/imagem/${part}-${version}.webp`;
}

// Pagina publica: identidade SOMENTE da publicacao vigente (versoes devolvidas pelo resolvedor), pela rota publica.
export function publicMenuPage(code: string, menu: PublicMenu): MenuPageContent {
  const { identity, ...content } = menu;
  if (!identity || !isPublicCode(code)) return { ...content, identity: null };
  const image = (part: "perfil" | "capa", value: PublicIdentityImage) => ({ src: publicImagePath(code, part, value.version), framing: value.framing });
  return { ...content, identity: { profile: image("perfil", identity.profile), cover: identity.cover ? image("capa", identity.cover) : null } };
}

// Enquadramento publicado: foco como ponto de ancoragem e zoom como escala a partir dele (mesma regra do editor).
// Valor fora do contrato vira o padrao (centro, sem zoom); a saida contem somente numeros formatados.
const unitOr = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.5);
export function framingCss(framing: PageFraming): string {
  const point = `${Math.round(unitOr(framing.focusX) * 10000) / 100}% ${Math.round(unitOr(framing.focusY) * 10000) / 100}%`;
  const zoom = typeof framing.zoom === "number" && Number.isFinite(framing.zoom) && framing.zoom >= 1 ? Math.round(framing.zoom * 10000) / 10000 : 1;
  return `object-position:${point};transform:scale(${zoom});transform-origin:${point}`;
}

// 08F.2/08F.3: connect-src 'self' SOMENTE com os paineis Pix ou Wi-Fi (POST /p/{codigo}/pix e /p/{codigo}/wifi da propria origem).
const cspFor = (styles: string[], nonce: string | null, connect = false) => `default-src 'none'; style-src ${styles.map(sha256Source).join(" ")}; img-src 'self'; font-src 'self'; `
  + (nonce ? `script-src 'nonce-${nonce}'; ` : "") + (connect ? "connect-src 'self'; " : "") + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// ===== 08F.4: barra P3 e paineis (infraestrutura; Pix e Wi-Fi reais chegam no 08F.2/08F.3) =====
// So entram quando a pagina recebe `extras` (o resolvedor ainda nao fornece nenhum): sem extras, a pagina continua
// identica e sem JavaScript. Com extras: um bloco CSS proprio (hash), paineis <dialog> e UM script da propria origem
// (/menu/extras.<hash>.js) autorizado por nonce da resposta e verificado por integridade (SRI). Sem JavaScript a barra
// fica oculta (classe `js`), para nao exibir botoes que nao funcionariam.
export type MenuExtraId = "pix" | "wifi";
export type MenuExtraPanel = { id: MenuExtraId; label: string; shortLabel: string; title: string; body: ExtrasHtml };
const extraIds: readonly MenuExtraId[] = ["pix", "wifi"];
const extraIcons: Record<MenuExtraId, string> = {
  pix: svg('<path d="M12 3.2 20.8 12 12 20.8 3.2 12z"/><path d="m8.6 9.2 2.1 2.1a1.8 1.8 0 0 0 2.6 0l2.1-2.1M8.6 14.8l2.1-2.1a1.8 1.8 0 0 1 2.6 0l2.1 2.1"/>', 20),
  wifi: svg('<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19.2" r=".9" fill="currentColor"/>', 20),
};
const closeIcon = svg('<path d="M6 6l12 12M18 6 6 18"/>', 20);

const extrasStyle = ".light{--dock-bg:#FFFFFF;--dock-line:rgb(3 4 7/.10);--dock-shadow:0 1px 2px rgb(3 4 7/.06),0 18px 40px -18px rgb(3 4 7/.45);"
  + "--press:rgb(3 4 7/.05);--surface:#FFFFFF;--surface-2:#ECECE8;--surface-3:#F5F5F2;--sheet:#FFFFFF;--scrim:rgb(3 4 7/.48);"
  + "--sheet-shadow:0 -12px 48px -16px rgb(3 4 7/.35)}"
  + ".dark{--dock-bg:#16181E;--dock-line:rgb(245 245 242/.12);--dock-shadow:0 18px 40px -18px rgb(0 0 0/.9);"
  + "--press:rgb(245 245 242/.06);--surface:#1C1F26;--surface-2:#262A32;--surface-3:#101217;--sheet:#101217;--scrim:rgb(0 0 0/.62);"
  + "--sheet-shadow:0 -12px 48px -16px rgb(0 0 0/.8)}"
  + "body{--dock-h:3.75rem;--dock-gap:.75rem}"
  + ".sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}"
  + "button{font:inherit;color:inherit;cursor:pointer}"
  // Barra flutuante: so com JavaScript ativo; a pagina reserva o espaco dela para nada ficar escondido atras.
  + ".dock{display:none}"
  + ".js .dock{display:block;position:fixed;left:0;right:0;bottom:0;z-index:5;pointer-events:none;"
  + "padding:0 max(.75rem,env(safe-area-inset-right)) calc(var(--dock-gap) + env(safe-area-inset-bottom)) max(.75rem,env(safe-area-inset-left))}"
  + ".js main{padding-bottom:calc(var(--dock-h) + var(--dock-gap) + 1.5rem + env(safe-area-inset-bottom))}"
  + '.dock::before{content:"";position:absolute;inset:auto 0 0 0;height:calc(var(--dock-h) + var(--dock-gap) + 1.5rem + env(safe-area-inset-bottom));'
  + "background:linear-gradient(to top,var(--bg) 62%,transparent);pointer-events:none}"
  + ".dock-in{position:relative;pointer-events:auto;max-width:26rem;height:var(--dock-h);margin:0 auto;display:flex;align-items:stretch;gap:.25rem;"
  + "padding:.375rem;border-radius:999px;background:var(--dock-bg);border:1px solid var(--dock-line);box-shadow:var(--dock-shadow)}"
  + ".seg{flex:1 1 auto;min-width:0;display:flex;align-items:center;justify-content:center;gap:.625rem;padding:0 .875rem 0 .375rem;border:0;"
  + "border-radius:999px;background:transparent;color:var(--ink);font-weight:700;font-size:.9375rem;letter-spacing:-.005em;"
  + "touch-action:manipulation;transition:background-color .16s ease}"
  + ".seg .ico{width:2.5rem;height:2.5rem;border-radius:50%;flex:none;transition:transform .18s var(--ease)}"
  + ".seg .txt{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}"
  + ".seg:hover{background:var(--press)}.seg:active{background:var(--surface-2)}.seg:active .ico{transform:scale(.9)}"
  + ".seg:focus-visible{outline-offset:-3px}"
  + ".dock .sep{flex:none;width:1px;margin:.75rem 0;background:var(--line)}"
  + "@media (max-width:29.99rem){.dock-in:has(.sep) .seg .lg{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}}"
  + "@media (max-width:22.5rem){.seg .lg{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}.seg{gap:.5rem;padding:0 .625rem 0 .25rem}.seg .ico{width:2.25rem;height:2.25rem}}"
  + "@media (max-width:16rem){.seg .ico{display:none}.seg{padding:0 .5rem}}"
  // Paineis: folha que sobe do rodape no celular; janela centralizada a partir de 48rem.
  + "html.painel-aberto{overflow:hidden}"
  + "dialog.sheet{position:fixed;inset:auto 0 0 0;margin:0 auto;width:100%;max-width:30rem;"
  + "max-height:calc(100dvh - max(2.5rem,env(safe-area-inset-top) + 1rem));padding:0;border:0;border-radius:1.75rem 1.75rem 0 0;"
  + "background:var(--sheet);color:var(--ink);box-shadow:var(--sheet-shadow);overflow:auto;overscroll-behavior:contain}"
  + "dialog.sheet::backdrop{background:var(--scrim)}"
  + "dialog.sheet[open]{animation:sobe .28s var(--ease)}dialog.sheet[open]::backdrop{animation:veu .28s ease}"
  + "@keyframes sobe{from{transform:translateY(32px);opacity:.5}to{transform:none;opacity:1}}@keyframes veu{from{opacity:0}to{opacity:1}}"
  + ".sh-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:.75rem;padding:1.25rem .75rem .75rem 1.25rem;background:var(--sheet)}"
  + '.sh-head::before{content:"";position:absolute;top:.5rem;left:50%;width:2.25rem;height:.25rem;border-radius:9px;background:var(--line-strong);'
  + "transform:translateX(-50%)}"
  + ".sh-head .ico{width:2.5rem;height:2.5rem;border-radius:50%;flex:none}"
  + ".sh-head h2{flex:1;min-width:0;overflow-wrap:anywhere;margin:0;font:600 1.25rem/1.25 var(--font-d);letter-spacing:-.02em}"
  + ".sh-head h2:focus{outline:0}"
  + ".x{width:2.75rem;height:2.75rem;border-radius:50%;border:0;background:var(--surface-2);display:grid;place-items:center;flex:none}"
  + ".sh-body{display:flex;flex-direction:column;gap:1rem;padding:.25rem 1.25rem calc(1.5rem + env(safe-area-inset-bottom))}"
  + "@media (min-width:48rem){dialog.sheet{inset:0;margin:auto;border-radius:1.75rem;max-height:min(46rem,calc(100dvh - 3rem));"
  + "max-width:min(40rem,calc(100% - 3rem));box-shadow:0 2px 6px rgb(3 4 7/.06),0 32px 64px -20px rgb(3 4 7/.4)}"
  + "dialog.sheet[open]{animation:aparece .2s ease-out}@keyframes aparece{from{opacity:0;transform:scale(.985)}to{opacity:1;transform:none}}"
  + ".sh-head::before{display:none}.sh-head{padding:1.5rem 1.5rem 1rem 2rem}.sh-body{padding:.5rem 2rem 2rem}}"
  // Blocos basicos para o conteudo dos paineis (08F.2/08F.3).
  + ".cartao{padding:1rem;border-radius:1.25rem;background:var(--surface-3);border:1px solid var(--line)}"
  + ".rotulo{display:block;color:var(--muted);font-size:.8125rem;font-weight:600}"
  + ".btn{display:flex;width:100%;align-items:center;justify-content:center;gap:.625rem;min-height:3.5rem;padding:.75rem 1.25rem;border-radius:999px;"
  + "border:1px solid transparent;font-weight:700;touch-action:manipulation;transition:transform .14s var(--ease),background-color .18s ease,color .18s ease}"
  + ".btn:active:not([disabled]){transform:scale(.985)}.btn.pri{background:var(--ink);color:var(--bg)}"
  + ".btn.pri.feito{background:var(--surface-2);color:var(--ink);border-color:var(--line-strong)}"
  + ".btn.sec{background:transparent;border-color:var(--line-strong);color:var(--ink);min-height:3rem}"
  + ".qr{display:grid;justify-items:center;gap:.625rem;padding:1.25rem 1rem 1rem;border-radius:1.25rem;background:#fff;border:1px solid var(--line);color:#030407}"
  + ".qr [data-qr]{width:100%;max-width:13.5rem;aspect-ratio:1;display:grid;place-items:center;text-align:center;font-size:.8125rem}"
  + ".qr [data-qr] svg{width:100%;height:auto}"
  + ".nota{margin:0;color:var(--muted);font-size:.8125rem}"
  // 08F.2: painel Pix (recebedor, chave, valor opcional, QR gerado no servidor, Copia e Cola).
  + ".receb{display:flex;align-items:center;gap:.75rem}.receb b{display:block;font-size:1.0625rem;line-height:1.3;overflow-wrap:anywhere}"
  + ".receb .av{width:2.75rem;height:2.75rem;border-radius:50%;display:grid;place-items:center;background:var(--ink);color:var(--bg);"
  + "font:700 1.125rem var(--font-d);flex:none}.receb .cid{display:block;color:var(--muted);font-size:.8125rem}"
  + ".pix,.wifi{display:flex;flex-direction:column;gap:1rem}.chave .linha{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .75rem;margin-top:.375rem}"
  // Revisao V1 (26/11/2026): valor longo (e-mail, chave, senha) ocupa a linha inteira e o botao desce, em vez de quebrar no meio.
  // Nome da rede e texto para pessoas: fonte de titulo (a senha segue monoespacada, para distinguir l/1 e O/0).
  + ".wifi [data-wifi-rede]{font:700 1.125rem/1.3 var(--font-d);letter-spacing:-.015em}"
  + ".chave code{flex:1 1 auto;min-width:0;font:600 .9375rem/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}"
  + ".mini{display:inline-flex;align-items:center;gap:.375rem;min-height:2.75rem;padding:0 .875rem;border-radius:999px;"
  + "border:1px solid var(--line-strong);background:var(--surface);font-weight:600;font-size:.875rem;flex:none;touch-action:manipulation}"
  + ".mini.feito{border-color:var(--ink)}"
  + ".campo>label{display:flex;justify-content:space-between;align-items:baseline;font-weight:600;font-size:.9375rem}"
  + ".campo>label small{font-weight:500;color:var(--muted);font-size:.8125rem}"
  + ".valor{display:flex;align-items:center;gap:.5rem;margin-top:.5rem;padding:.375rem .375rem .375rem 1rem;border-radius:1.125rem;"
  + "border:1.5px solid var(--line-strong);background:var(--surface)}"
  + ".valor:focus-within{border-color:var(--focus)}.valor.invalido{border-color:#C2261D}"
  + ".valor .moeda{font:600 1.375rem/1 var(--font-d);color:var(--muted)}"
  + ".valor input{flex:1;min-width:0;width:100%;min-height:3.25rem;border:0;outline:0;background:transparent;color:var(--ink);"
  + "font:600 2rem/1.1 var(--font-d);letter-spacing:-.02em;font-variant-numeric:tabular-nums}"
  + ".valor input::placeholder{color:var(--line-strong)}"
  + ".ajuda{margin:.5rem 0 0;color:var(--muted);font-size:.8125rem}.ajuda.erro{color:#C2261D;font-weight:600}"
  + ".dark .valor.invalido{border-color:#FF8A80}.dark .ajuda.erro{color:#FF8A80}"
  + ".qr .alvo{width:100%;max-width:13.5rem;aspect-ratio:1;display:grid;place-items:center;transition:opacity .18s ease}"
  + ".qr .alvo svg{width:100%;height:auto}.qr[data-estado=gerando] .alvo,.qr[data-estado=erro] .alvo,.qr[data-estado=vazio] .alvo{opacity:.12}"
  + ".qr .qv{margin:0;max-width:100%;text-align:center;overflow-wrap:anywhere;font:600 1.0625rem/1.3 var(--font-d);font-variant-numeric:tabular-nums}"
  + ".btn[disabled]{opacity:.55;cursor:not-allowed}"
  + "@media (prefers-reduced-motion:reduce){dialog.sheet[open],dialog.sheet[open]::backdrop{animation:none}}"
  // ===== Etapa 3 ("Chegada"): servicos na mesma linguagem do menu =====
  // Dock: pilula translucida e neutra (a cor do lugar fica com a acao-heroi); chega depois da folha.
  + ".dock-in{background:color-mix(in srgb,var(--dock-bg) 84%,transparent);-webkit-backdrop-filter:blur(16px) saturate(1.4);backdrop-filter:blur(16px) saturate(1.4)}"
  + ".seg .ico{background:var(--ink);color:var(--bg)}.seg{overflow:hidden;isolation:isolate;position:relative}"
  // Paleta ADSCOM: os servicos (Pix e Wi-Fi) sao da ADSCOM, entao usam o Electric Cobalt Blue (texto branco 6:1) na barra e
  // no cabecalho do painel; a confirmacao de "copiado" usa o Acid Lime com Midnight Black (17:1), nos dois temas.
  + ".seg .ico,.sh-head .ico{background:#1558C9;color:#FFFFFF}"
  + ".btn.pri.feito,.mini.feito{background:#D4FF24;color:#030407;border-color:#D4FF24}"
  + ".seg .onda-toque{background:color-mix(in srgb,var(--ink) 14%,transparent)}"
  + ".js .dock-in{animation:dock .4s .8s var(--ease) backwards}@keyframes dock{from{transform:translateY(1rem);opacity:0}}"
  // Computador (>= 64rem, foto a esquerda e folha a direita): a barra acompanha a COLUNA DO MENU, sem cobrir a foto.
  // Centro da coluna direita = margem lateral + 4rem (padding + gap) + 77,5% da largura util (colunas 1,1fr | 0,9fr).
  + "@media (min-width:64rem){.js .dock{padding-left:0;padding-right:0}.dock::before{display:none}"
  + ".dock-in{margin:0;width:min(26rem,calc(.45 * (min(100vw,72rem) - 6rem)));"
  + "left:calc((100vw - min(100vw,72rem)) / 2 + 4rem + .775 * (min(100vw,72rem) - 6rem));translate:-50% 0}}"
  + ".mini{position:relative;overflow:hidden;isolation:isolate}"
  // Revisao V1: estado de mouse nos botoes dos paineis (somente com mouse; no toque fica a onda).
  + "@media (hover:hover) and (pointer:fine){.mini:not(.feito):hover{background:var(--surface-2)}.x:hover{background:color-mix(in srgb,var(--ink) 14%,var(--sheet))}.btn.sec:hover{background:var(--press)}"
  + ".btn.pri:not(.feito):not([disabled]):hover{background:color-mix(in srgb,var(--ink) 86%,var(--bg))}}"
  // QR: o anterior esmaece na hora; o novo aparece com um esmaecimento curto.
  + ".qr .alvo{transition:opacity .2s ease}.qr[data-estado=pronto] .alvo svg{animation:surge .25s ease}@keyframes surge{from{opacity:0}}";

// Nonce por resposta (128 bits, base64). Aceita um nonce externo somente no mesmo formato.
const noncePattern = /^[A-Za-z0-9+/]{22,}={0,2}$/;
const newNonce = () => randomBytes(16).toString("base64");

function validExtras(extras: unknown): MenuExtraPanel[] {
  if (extras === undefined) return [];
  if (!Array.isArray(extras) || extras.length > extraIds.length) throw new Error("extras invalidos");
  const seen = new Set<string>();
  for (const panel of extras as MenuExtraPanel[]) {
    if (!extraIds.includes(panel?.id) || seen.has(panel.id)) throw new Error("painel desconhecido ou repetido");
    if (!isExtrasHtml(panel.body)) throw new Error("corpo do painel precisa vir de extrasHtml");
    for (const text of [panel.label, panel.shortLabel, panel.title]) if (typeof text !== "string" || !text.trim()) throw new Error("rotulo do painel");
    seen.add(panel.id);
  }
  return extras as MenuExtraPanel[];
}

function extrasMarkup(extras: MenuExtraPanel[]): string {
  const label = (panel: MenuExtraPanel) => panel.label !== panel.shortLabel && panel.label.endsWith(panel.shortLabel)
    ? `<span class="lg">${escapeHtml(panel.label.slice(0, -panel.shortLabel.length))}</span>${escapeHtml(panel.shortLabel)}`
    : escapeHtml(panel.label);
  const segments = extras.map(panel => `<button type="button" class="seg" data-abre="painel-${panel.id}" aria-haspopup="dialog" aria-controls="painel-${panel.id}">`
    + `<span class="ico">${extraIcons[panel.id]}</span><span class="txt">${label(panel)}</span></button>`).join('<span class="sep" aria-hidden="true"></span>');
  const dialogs = extras.map(panel => `<dialog class="sheet" id="painel-${panel.id}" aria-labelledby="painel-${panel.id}-t">`
    + `<div class="sh-head"><span class="ico">${extraIcons[panel.id]}</span><h2 id="painel-${panel.id}-t" tabindex="-1">${escapeHtml(panel.title)}</h2>`
    + `<button type="button" class="x" data-fecha aria-label="Fechar">${closeIcon}</button></div>`
    + `<div class="sh-body">${panel.body.html}</div></dialog>`).join("");
  return `<nav class="dock" aria-label="Serviços desta unidade"><div class="dock-in">${segments}</div></nav>${dialogs}`
    + '<div id="vivo" class="sr" aria-live="polite"></div>';
}

export function renderMenuPage(content: MenuPageContent & { extras?: MenuExtraPanel[] }, options: { nonce?: string } = {}): MenuPage {
  const { extras: rawExtras, ...menu } = content;
  const extras = validExtras(rawExtras);
  if (options.nonce !== undefined && !noncePattern.test(options.nonce)) throw new Error("nonce invalido");
  // Etapa 3: o script proprio (toque, paineis) vai em todos os menus; a pagina continua completa sem ele.
  const nonce = options.nonce ?? newNonce();
  const theme = menu.theme === "DARK" ? "dark" : "light";
  const name = escapeHtml(menu.name);
  const cover = menu.identity?.cover && acceptedSrc(menu.identity.cover.src, "capa") ? menu.identity.cover : null;
  const profile = menu.identity?.profile && acceptedSrc(menu.identity.profile.src, "perfil") ? menu.identity.profile : null;
  // Capa e foto decorativas (alt vazio / aria-hidden): o nome e o titulo da pagina.
  const palcoHtml = cover
    ? `<div class="palco"><img class="ic" src="${escapeHtml(cover.src)}" alt="" decoding="async" fetchpriority="high"></div>`
    : '<div class="palco vazio"></div>';
  const initial = escapeHtml(menuInitial(menu.name));
  const faceHtml = profile
    ? `<div class="face foto" aria-hidden="true"><img class="ip" src="${escapeHtml(profile.src)}" alt="" decoding="async"></div>`
    : `<div class="face" aria-hidden="true">${initial}</div>`;
  // Cabecalho compacto (decorativo, duplicado do titulo): aparece ao rolar.
  const topoHtml = `<div class="topo" aria-hidden="true"><span class="ft">${profile ? `<img class="ip" src="${escapeHtml(profile.src)}" alt="" decoding="async">` : initial}</span>`
    + `<span>${name}</span></div>`;
  const framing = (cover ? `.ic{${framingCss(cover.framing)}}` : "") + (profile ? `.ip{${framingCss(profile.framing)}}` : "");
  // Etapa 4: tokens da cor do menu (bloco por resposta, hash na CSP); sem trio valido, o Cobalt da ADSCOM.
  const place = menuAccentCss(menu.accent, menu.theme === "DARK" ? "DARK" : "LIGHT");
  const styles = [menuStyle, ...(extras.length ? [extrasStyle] : []), ...(place ? [place] : []), ...(framing ? [framing] : [])];
  // Tres niveis (direcao "Chegada"): o 1o botao e a acao-heroi (o Google, quando publicado, ja vem na posicao 1 pelo
  // banco, com o rotulo padronizado e as estrelas), os 4 seguintes sao atalhos em grade e o restante vira lista.
  const atalhos = Math.min(4, Math.max(0, menu.buttons.length - 1));
  const lastItem = menu.buttons.length - 1;
  const items = menu.buttons.map((button, index) => {
    const google = button.type === "GOOGLE_REVIEW";
    const level = index === 0 ? "heroi" : index <= 4 ? "atalho" : "item";
    const classes = [level, google ? "g" : "", level === "atalho" && index === atalhos && atalhos % 2 === 1 ? "so" : "",
      level === "item" && index === 5 ? "ini" : "", level === "item" && index === lastItem ? "fim" : ""].filter(Boolean).join(" ");
    const label = escapeHtml(google ? googleReviewLabel : button.title ?? "");
    const marca = button.type === "WEBSITE" ? menuBrandOf(button.url) : null;
    const text = level === "heroi" && google ? `<span class="label">${label}<span class="stars">${stars}</span></span>` : `<span class="label">${label}</span>`;
    return `<li class="${classes}"><a class="tile" data-tipo="${button.type}"${marca ? ` data-marca="${marca}"` : ""} href="${escapeHtml(button.url)}" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer">`
      + `<span class="ico">${marca ? brandIcons[marca] : icons[button.type]}</span>${text}<span class="go">${arrow}</span></a></li>`;
  }).join("");
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
    + `<meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="${theme}"><meta name="theme-color" content="${theme === "dark" ? "#030407" : "#F7F7F4"}"><title>${name}</title>`
    + styles.map(css => `<style>${css}</style>`).join("") + `</head><body class="${theme}${extras.length ? " tem-extras" : ""}"><main>${topoHtml}${palcoHtml}`
    + `<div class="folha"><header>${faceHtml}<h1>${name}</h1>`
    + (menu.description === null ? "" : `<p class="desc">${escapeHtml(menu.description)}</p>`)
    + `</header><nav aria-label="Links de ${name}"><ul class="links">${items}</ul></nav>`
    + `<footer>${steps}<span>Powered by <b>ADSCOM</b></span></footer></div></main>${extras.length ? extrasMarkup(extras) : ""}`
    + `<script src="${menuExtrasScript.file}" integrity="${menuExtrasScript.integrity}" nonce="${nonce}" defer></script></body></html>`;
  return { html, csp: cspFor(styles, nonce, extras.length > 0) };
}

const baseHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
} as const;

// `code` so e usado para montar as URLs publicas das imagens da PROPRIA placa (nunca em paginas de erro).
// `extras`: paineis da barra P3 ja resolvidos SOMENTE do publicado (08F.2: Pix da unidade).
export function buildResolverResponse(decision: ResolverDecision, method: "GET" | "HEAD", code: string, extras: MenuExtraPanel[] = []): Response {
  if (decision.kind === "REDIRECT") {
    return new Response(null, { status: 302, headers: { ...baseHeaders, Location: decision.url } });
  }
  if (decision.kind === "MENU") {
    // C11: 200 sem cache; sem cookies; a pagina so existe pela URL permanente da placa.
    const { html, csp } = renderMenuPage({ ...publicMenuPage(code, decision.menu), ...(extras.length ? { extras } : {}) });
    return new Response(method === "HEAD" ? null : html, { status: 200, headers: {
      ...baseHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
      "Content-Length": String(Buffer.byteLength(html, "utf8")),
    } });
  }
  const unavailable = decision.kind === "UNAVAILABLE";
  const body = unavailable ? unavailableBody : temporaryErrorBody;
  const headers: Record<string, string> = {
    ...baseHeaders,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": unavailableCsp,
    "Content-Length": String(Buffer.byteLength(body, "utf8")),
  };
  if (!unavailable) headers["Retry-After"] = "30";
  return new Response(method === "HEAD" ? null : body, { status: unavailable ? 404 : 503, headers });
}
