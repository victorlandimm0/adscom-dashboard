// 08F.4: comportamento da barra P3 e dos paineis do menu publico. Empacotado por scripts/build-menu-extras.mjs num
// unico arquivo da propria origem (/menu/extras.<hash>.js), dentro de um escopo fechado, junto da biblioteca
// qrcode-generator (MIT). Direcao "Chegada", etapa 3: carregado em TODOS os menus (CSP por nonce + integridade); a
// pagina continua completa sem ele.
// Regras: nenhum HTML construido por string (somente DOM), chamadas de rede so a propria origem (Pix e Wi-Fi), nenhum armazenamento,
// nenhum estilo inline por atributo (posicoes so por variaveis CSS via CSSOM). O conteudo vem do servidor ja escapado.
"use strict";

var root = document.documentElement;
root.classList.add("js");
var live = document.getElementById("vivo");
var origem = null;
var semMovimento = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

// ---------- Toque (etapa 3): o mesmo retorno visual do mouse, sem depender de hover ----------
var tocaveis = ".tile, .seg, .btn, .mini";
function marcarToque(el) {
  el.classList.remove("toca");
  void el.offsetWidth; // reinicia as animacoes do gesto
  el.classList.add("toca");
  clearTimeout(el._toca);
  el._toca = setTimeout(function () { el.classList.remove("toca"); }, 850);
}
function onda(el, x, y) {
  if (semMovimento.matches) return;
  var r = el.getBoundingClientRect();
  var o = document.createElement("span");
  o.className = "onda-toque";
  o.setAttribute("aria-hidden", "true");
  o.style.setProperty("--x", (x - r.left) + "px");
  o.style.setProperty("--y", (y - r.top) + "px");
  o.style.setProperty("--s", (Math.max(r.width, r.height) * 2.4) + "px");
  el.appendChild(o);
  o.addEventListener("animationend", function () { o.remove(); });
}
document.addEventListener("pointerdown", function (evento) {
  var el = evento.target instanceof Element ? evento.target.closest(tocaveis) : null;
  if (!el || el.disabled) return;
  marcarToque(el);
  if (!el.classList.contains("btn")) onda(el, evento.clientX, evento.clientY);
}, { passive: true });
// Teclado: Enter/Espaco tambem mostram o gesto.
document.addEventListener("keydown", function (evento) {
  if (evento.key !== "Enter" && evento.key !== " ") return;
  var el = evento.target instanceof Element ? evento.target.closest(tocaveis) : null;
  if (el) marcarToque(el);
});
// Saida: ao seguir um link do menu a folha recua de leve; a navegacao NAO e atrasada. Desfeito ao voltar.
document.addEventListener("click", function (evento) {
  var link = evento.target instanceof Element ? evento.target.closest("a.tile") : null;
  if (!link || evento.defaultPrevented || evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.button !== 0) return;
  root.classList.add("saindo");
});
window.addEventListener("pageshow", function () { root.classList.remove("saindo"); });

function anunciar(texto) {
  if (!live) return;
  live.textContent = "";
  setTimeout(function () { live.textContent = texto; }, 30);
}

// ---------- QR Code (SVG construido por DOM) ----------
var svgNs = "http://www.w3.org/2000/svg";
function qrSvg(texto, rotulo) {
  qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
  var qr = qrcode(0, "M");
  qr.addData(texto, "Byte");
  qr.make();
  var n = qr.getModuleCount();
  var d = "";
  for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (qr.isDark(r, c)) d += "M" + c + " " + r + "h1v1h-1z";
  var svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("viewBox", "-4 -4 " + (n + 8) + " " + (n + 8));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", rotulo || "QR Code");
  svg.setAttribute("shape-rendering", "crispEdges");
  var fundo = document.createElementNS(svgNs, "rect");
  fundo.setAttribute("x", "-4"); fundo.setAttribute("y", "-4");
  fundo.setAttribute("width", String(n + 8)); fundo.setAttribute("height", String(n + 8)); fundo.setAttribute("fill", "#fff");
  var path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", d); path.setAttribute("fill", "#030407");
  svg.appendChild(fundo); svg.appendChild(path);
  return svg;
}
function desenharQrs(escopo) {
  var alvos = escopo.querySelectorAll("[data-qr]");
  for (var i = 0; i < alvos.length; i++) {
    var alvo = alvos[i];
    var texto = alvo.getAttribute("data-qr");
    if (!texto || alvo.getAttribute("data-qr-pronto") === texto) continue;
    try {
      alvo.replaceChildren(qrSvg(texto, alvo.getAttribute("data-qr-label")));
      alvo.setAttribute("data-qr-pronto", texto);
    } catch {
      alvo.replaceChildren(document.createTextNode("QR Code indisponível no momento."));
    }
  }
}

// ---------- Copiar (API moderna em contexto seguro; alternativa por selecao disparada pelo toque) ----------
function copiarAlternativo(texto) {
  var area = document.createElement("textarea");
  area.value = texto;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.className = "sr";
  (document.querySelector("dialog[open]") || document.body).appendChild(area);
  area.focus();
  area.select();
  area.setSelectionRange(0, texto.length);
  var ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  area.remove();
  return ok;
}
function copiar(texto) {
  if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(texto).then(function () { return true; }, function () { return copiarAlternativo(texto); });
  }
  return Promise.resolve(copiarAlternativo(texto));
}

// ---------- Pix (08F.2): BR Code e QR gerados no SERVIDOR; aqui so o desenho e a ordem das geracoes ----------
// Unica chamada de rede do script: POST para a propria origem, sem credenciais, sem cache e sem seguir redirecionamento.
// Cada mudanca do valor invalida na hora o QR e o Copia e Cola anteriores; so a ULTIMA geracao valida e exibida.
function aviso(mensagem) { var falha = new Error(mensagem); falha.name = "Aviso"; return falha; }
var valorValido = /^(?:0|[1-9]\d{0,4})(?:[.,]\d{1,2})?$/;
function desenharMatriz(alvo, qr, rotulo) {
  var n = qr.size;
  var svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("viewBox", "-4 -4 " + (n + 8) + " " + (n + 8));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", rotulo);
  svg.setAttribute("shape-rendering", "crispEdges");
  var fundo = document.createElementNS(svgNs, "rect");
  fundo.setAttribute("x", "-4"); fundo.setAttribute("y", "-4");
  fundo.setAttribute("width", String(n + 8)); fundo.setAttribute("height", String(n + 8)); fundo.setAttribute("fill", "#fff");
  var path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", qr.d); path.setAttribute("fill", "#030407");
  svg.appendChild(fundo); svg.appendChild(path);
  alvo.replaceChildren(svg);
}
function prepararPix(caixa) {
  if (caixa.getAttribute("data-pix-pronto")) return;
  caixa.setAttribute("data-pix-pronto", "1");
  var endpoint = caixa.getAttribute("data-pix");
  var versao = caixa.getAttribute("data-pix-versao");
  var entrada = caixa.querySelector("#pix-valor");
  var campo = caixa.querySelector(".valor");
  var ajuda = caixa.querySelector("[data-pix-ajuda]");
  var ajudaPadrao = ajuda ? ajuda.textContent : "";
  var quadro = caixa.querySelector("[data-pix-qr]");
  var alvo = caixa.querySelector("[data-pix-alvo]");
  var legenda = caixa.querySelector("[data-pix-legenda]");
  var botao = caixa.querySelector("[data-pix-copiar]");
  var geracao = 0;
  var espera = null;

  function invalidar(estado, mensagem) {
    geracao++;
    quadro.setAttribute("data-estado", estado);
    botao.disabled = true;
    botao.removeAttribute("data-copiar");
    if (legenda) legenda.textContent = mensagem || "";
  }
  function erro(mensagem) {
    quadro.setAttribute("data-estado", "erro");
    if (legenda) legenda.textContent = mensagem;
    anunciar(mensagem);
  }
  function gerar() {
    var minha = geracao;
    var valor = entrada ? entrada.value.trim() : "";
    fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ valor: valor, versao: versao }),
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" })
      .then(function (resposta) {
        if (minha !== geracao) return null;
        if (resposta.status === 409) throw aviso("Os dados de Pix desta unidade foram atualizados. Recarregue a página.");
        if (resposta.status === 429) throw aviso("Muitas tentativas em pouco tempo. Aguarde alguns segundos.");
        if (resposta.status === 422) throw aviso("Valor inválido.");
        if (!resposta.ok) throw aviso("Não foi possível gerar o Pix agora. Tente novamente.");
        return resposta.json();
      })
      .then(function (dados) {
        if (!dados || minha !== geracao) return; // resposta antiga: descartada
        if (typeof dados.payload !== "string" || !dados.qr || typeof dados.qr.d !== "string" || !/^(?:M\d{1,3} \d{1,3}h1v1h-1z)+$/.test(dados.qr.d)
          || typeof dados.qr.size !== "number") throw aviso("Não foi possível gerar o Pix agora. Tente novamente.");
        var rotulo = dados.valor ? "QR Code Pix de " + dados.valor : "QR Code Pix sem valor definido";
        desenharMatriz(alvo, dados.qr, rotulo);
        quadro.setAttribute("data-estado", "pronto");
        if (legenda) legenda.textContent = dados.valor || "Valor definido no app do banco";
        botao.setAttribute("data-copiar", dados.payload);
        botao.disabled = false;
        anunciar(dados.valor ? "QR Code Pix atualizado para " + dados.valor + "." : "QR Code Pix pronto.");
      })
      .catch(function (falha) {
        if (minha !== geracao) return;
        erro(falha && falha.name === "Aviso" ? falha.message : "Não foi possível gerar o Pix agora. Tente novamente.");
      });
  }
  function aoMudar() {
    clearTimeout(espera);
    var valor = entrada.value.trim();
    var ok = valor === "" || valorValido.test(valor);
    campo.classList.toggle("invalido", !ok);
    entrada.setAttribute("aria-invalid", ok ? "false" : "true");
    if (ajuda) { ajuda.textContent = ok ? ajudaPadrao : "Use até duas casas decimais, por exemplo 12,50 (máximo R$ 99.999,99)."; ajuda.classList.toggle("erro", !ok); }
    if (!ok) { invalidar("erro", "Corrija o valor para gerar o QR."); return; }
    invalidar("gerando", "Atualizando…");
    espera = setTimeout(gerar, 350);
  }
  if (entrada) {
    entrada.addEventListener("input", aoMudar);
    entrada.addEventListener("keydown", function (evento) { if (evento.key === "Enter") { evento.preventDefault(); entrada.blur(); } });
  }
  invalidar("gerando", "Gerando…");
  gerar();
}

// ---------- Wi-Fi (08F.3): rede, senha e QR entregues pelo SERVIDOR so quando o visitante abre o painel ----------
// Nada da rede vem no HTML. Um pedido por abertura (sem cache e sem armazenamento); falha deixa o painel sem dados.
function prepararWifi(caixa) {
  if (caixa.getAttribute("data-wifi-pronto") === "1") return;
  caixa.setAttribute("data-wifi-pronto", "1");
  var rede = caixa.querySelector("[data-wifi-rede]");
  var senha = caixa.querySelector("[data-wifi-senha]");
  var senhaCaixa = caixa.querySelector("[data-wifi-senha-caixa]");
  var botao = caixa.querySelector("[data-wifi-copiar]");
  var quadro = caixa.querySelector("[data-wifi-qr]");
  var alvo = caixa.querySelector("[data-wifi-alvo]");
  var legenda = caixa.querySelector("[data-wifi-legenda]");
  quadro.setAttribute("data-estado", "gerando");
  if (legenda) legenda.textContent = "Carregando…";
  function falhar(mensagem) {
    caixa.removeAttribute("data-wifi-pronto"); // reabrir o painel tenta de novo
    rede.textContent = "Indisponível";
    senha.textContent = "Indisponível";
    botao.disabled = true;
    botao.removeAttribute("data-copiar");
    quadro.setAttribute("data-estado", "erro");
    if (legenda) legenda.textContent = mensagem;
    anunciar(mensagem);
  }
  fetch(caixa.getAttribute("data-wifi"), { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ versao: caixa.getAttribute("data-wifi-versao") }), credentials: "omit", cache: "no-store", redirect: "error",
    referrerPolicy: "no-referrer" })
    .then(function (resposta) {
      if (resposta.status === 409) throw aviso("Os dados do Wi-Fi desta unidade foram atualizados. Recarregue a página.");
      if (resposta.status === 429) throw aviso("Muitas tentativas em pouco tempo. Aguarde alguns segundos.");
      if (!resposta.ok) throw aviso("Não foi possível carregar o Wi-Fi agora. Tente novamente.");
      return resposta.json();
    })
    .then(function (dados) {
      if (!dados || typeof dados.rede !== "string" || (dados.senha !== null && typeof dados.senha !== "string") || !dados.qr
        || typeof dados.qr.d !== "string" || !/^(?:M\d{1,3} \d{1,3}h1v1h-1z)+$/.test(dados.qr.d) || typeof dados.qr.size !== "number")
        throw aviso("Não foi possível carregar o Wi-Fi agora. Tente novamente.");
      rede.textContent = dados.rede;
      if (dados.senha === null) {
        senhaCaixa.hidden = true;
      } else {
        senhaCaixa.hidden = false;
        senha.textContent = dados.senha;
        botao.setAttribute("data-copiar", dados.senha);
        botao.disabled = false;
      }
      desenharMatriz(alvo, dados.qr, "QR Code para conectar à rede " + dados.rede);
      quadro.setAttribute("data-estado", "pronto");
      if (legenda) legenda.textContent = dados.senha === null ? "Rede aberta, sem senha" : "Aponte a câmera para conectar";
      anunciar("Dados do Wi-Fi prontos.");
    })
    .catch(function (falha) {
      falhar(falha && falha.name === "Aviso" ? falha.message : "Não foi possível carregar o Wi-Fi agora. Tente novamente.");
    });
}

// ---------- Paineis ----------
function abrir(id, gatilho) {
  var painel = document.getElementById(id);
  if (!painel || typeof painel.showModal !== "function" || painel.open) return;
  origem = gatilho || document.activeElement;
  desenharQrs(painel);
  var pix = painel.querySelector("[data-pix]");
  if (pix) prepararPix(pix);
  var wifi = painel.querySelector("[data-wifi]");
  if (wifi) prepararWifi(wifi);
  painel.showModal();
  root.classList.add("painel-aberto");
  var titulo = painel.querySelector("h2");
  if (titulo) titulo.focus();
}
var paineis = document.querySelectorAll("dialog.sheet");
for (var i = 0; i < paineis.length; i++) {
  paineis[i].addEventListener("close", function () {
    root.classList.remove("painel-aberto");
    if (origem && typeof origem.focus === "function") origem.focus();
    origem = null;
  });
  // Toque fora do painel (no fundo escurecido) fecha.
  paineis[i].addEventListener("click", function (evento) { if (evento.target === evento.currentTarget) evento.currentTarget.close(); });
}

document.addEventListener("click", function (evento) {
  var alvo = evento.target instanceof Element ? evento.target : null;
  if (!alvo) return;
  var abre = alvo.closest("[data-abre]");
  if (abre) { abrir(abre.getAttribute("data-abre"), abre); return; }
  var fecha = alvo.closest("[data-fecha]");
  if (fecha) { var painel = fecha.closest("dialog"); if (painel) painel.close(); return; }
  var botao = alvo.closest("[data-copiar]");
  if (botao && !botao.disabled) {
    var texto = botao.getAttribute("data-copiar") || "";
    var rotulo = botao.querySelector(".rot") || botao;
    var original = botao.getAttribute("data-rotulo") || rotulo.textContent;
    botao.setAttribute("data-rotulo", original);
    copiar(texto).then(function (ok) {
      rotulo.textContent = ok ? (botao.getAttribute("data-copiado") || "Copiado") : "Não foi possível copiar";
      botao.classList.toggle("feito", ok);
      anunciar(ok ? (botao.getAttribute("data-anuncio") || "Copiado.") : "Não foi possível copiar. Selecione o texto e copie manualmente.");
      setTimeout(function () { rotulo.textContent = original; botao.classList.remove("feito"); }, 2600);
    });
  }
});
