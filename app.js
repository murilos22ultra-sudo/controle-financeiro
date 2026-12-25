"use strict";

/*
 * Controle financeiro — app estático (GitHub Pages).
 * Este código é público e NÃO contém nenhum dado financeiro.
 * Os lançamentos vivem em data.json no repositório PRIVADO de dados,
 * acessado pela API do GitHub com um token fine-grained do próprio usuário.
 * O token fica só no localStorage deste navegador e só é enviado para
 * api.github.com. Sem analytics, sem fontes ou scripts externos.
 */

var GITHUB_OWNER = "murilos22ultra-sudo";
var GITHUB_REPO_DADOS = "controle-financeiro-dados";
var GITHUB_ARQUIVO = "data.json";
var GITHUB_BRANCH = "main";
var TOKEN_STORAGE_KEY = "controleFinanceiro.githubToken";

/* ---------- Funções puras (testáveis fora do navegador) ---------- */

function normalizarTexto(texto) {
  return String(texto == null ? "" : texto)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

// Cartão de crédito fica fora do saldo; todo o resto (Pix, Dinheiro,
// Débito em conta ou outra forma) é tratado como à vista.
function ehCartaoCredito(formaPagamento) {
  return normalizarTexto(formaPagamento).indexOf("cartao") !== -1;
}

function mesDaData(data) {
  return String(data || "").slice(0, 7);
}

function transacoesDoMes(transacoes, mes) {
  return (transacoes || []).filter(function (t) {
    return mesDaData(t.date) === mes;
  });
}

// Resumo do mês em centavos. Saldo = receitas - despesas à vista.
function resumirMes(transacoes, mes) {
  var doMes = transacoesDoMes(transacoes, mes);
  var receitas = 0;
  var despesasAvista = 0;
  var despesasCartao = 0;
  doMes.forEach(function (t) {
    var valor = Math.round(Number(t.amountCents) || 0);
    if (t.kind === "income") {
      receitas += valor;
    } else if (ehCartaoCredito(t.paymentMethod)) {
      despesasCartao += valor;
    } else {
      despesasAvista += valor;
    }
  });
  return {
    receitasCents: receitas,
    despesasAvistaCents: despesasAvista,
    despesasCartaoCents: despesasCartao,
    despesasTotalCents: despesasAvista + despesasCartao,
    saldoCents: receitas - despesasAvista,
    quantidade: doMes.length
  };
}

// Aceita "123,45", "123.45", "1.234,56", "R$ 50", "50". Retorna centavos
// inteiros ou null se inválido.
function parseValorParaCentavos(texto) {
  if (texto == null) return null;
  var s = String(texto).trim().replace(/R\$\s*/i, "").replace(/\s+/g, "");
  if (!s) return null;
  var negativo = false;
  if (s.charAt(0) === "-") {
    negativo = true;
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s)) return null;

  var inteiro, fracao;
  if (s.indexOf(",") !== -1) {
    // Vírgula é o separador decimal; pontos são separadores de milhar.
    var partes = s.split(",");
    if (partes.length !== 2) return null;
    inteiro = partes[0].replace(/\./g, "");
    fracao = partes[1];
  } else if (s.indexOf(".") !== -1) {
    var pedacos = s.split(".");
    var ultimo = pedacos[pedacos.length - 1];
    if (pedacos.length > 2 || ultimo.length === 3) {
      // "1.234" ou "1.234.567": ponto como separador de milhar.
      inteiro = pedacos.join("");
      fracao = "";
    } else {
      inteiro = pedacos[0];
      fracao = ultimo;
    }
  } else {
    inteiro = s;
    fracao = "";
  }
  if (!/^\d*$/.test(inteiro) || !/^\d*$/.test(fracao)) return null;
  if (inteiro === "" && fracao === "") return null;
  if (fracao.length > 2) {
    // Arredonda para centavos.
    var arredondado = Math.round(parseFloat((inteiro || "0") + "." + fracao) * 100);
    return negativo ? -arredondado : arredondado;
  }
  fracao = (fracao + "00").slice(0, 2);
  var centavos = parseInt(inteiro || "0", 10) * 100 + parseInt(fracao, 10);
  return negativo ? -centavos : centavos;
}

function formatarCentavosParaCampo(centavos) {
  var valor = Math.abs(Math.round(Number(centavos) || 0));
  var inteiro = Math.floor(valor / 100);
  var fracao = String(valor % 100).padStart(2, "0");
  return inteiro + "," + fracao;
}

var formatadorBRL = null;
function formatarBRL(centavos) {
  if (!formatadorBRL) {
    formatadorBRL = new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL"
    });
  }
  return formatadorBRL.format((Number(centavos) || 0) / 100);
}

// Andamento do parcelamento, ex.: { rotulo: "3/5", percentual: 60,
// texto: "faltam 2 parcelas" }. Null quando não é parcelado.
function infoParcelamento(t) {
  var atual = t ? t.installmentCurrent : null;
  var total = t ? t.installmentTotal : null;
  if (!atual || !total || total < 1) return null;
  var faltam = total - atual;
  var texto;
  if (faltam <= 0) texto = "última parcela";
  else if (faltam === 1) texto = "falta 1 parcela";
  else texto = "faltam " + faltam + " parcelas";
  return {
    rotulo: atual + "/" + total,
    percentual: Math.min(100, Math.round((atual / total) * 100)),
    texto: texto
  };
}

function filtrarTransacoes(transacoes, filtros) {
  var busca = normalizarTexto(filtros.busca || "");
  return (transacoes || []).filter(function (t) {
    if (filtros.kind && t.kind !== filtros.kind) return false;
    if (filtros.categoria && t.category !== filtros.categoria) return false;
    if (filtros.pagamento && t.paymentMethod !== filtros.pagamento) return false;
    if (busca) {
      var texto = normalizarTexto(
        [t.description, t.category, t.paymentMethod, t.notes].join(" ")
      );
      if (texto.indexOf(busca) === -1) return false;
    }
    return true;
  });
}

function deslocarMes(mes, delta) {
  var partes = String(mes).split("-");
  var ano = parseInt(partes[0], 10);
  var m = parseInt(partes[1], 10) - 1 + delta;
  ano += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  return ano + "-" + String(m + 1).padStart(2, "0");
}

// Base64 com UTF-8 correto (acentos), nos dois sentidos.
function textoParaBase64(texto) {
  var bytes = new TextEncoder().encode(texto);
  var binario = "";
  var tamanhoBloco = 32768;
  for (var i = 0; i < bytes.length; i += tamanhoBloco) {
    binario += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + tamanhoBloco)
    );
  }
  return btoa(binario);
}

function base64ParaTexto(base64) {
  var binario = atob(String(base64).replace(/\s+/g, ""));
  var bytes = new Uint8Array(binario.length);
  for (var i = 0; i < binario.length; i++) {
    bytes[i] = binario.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    ehCartaoCredito: ehCartaoCredito,
    resumirMes: resumirMes,
    parseValorParaCentavos: parseValorParaCentavos,
    formatarCentavosParaCampo: formatarCentavosParaCampo,
    formatarBRL: formatarBRL,
    infoParcelamento: infoParcelamento,
    filtrarTransacoes: filtrarTransacoes,
    deslocarMes: deslocarMes,
    textoParaBase64: textoParaBase64,
    base64ParaTexto: base64ParaTexto
  };
}

/* ---------- App no navegador ---------- */

if (typeof document !== "undefined") {
  var estado = {
    token: null,
    dados: null, // conteúdo de data.json
    sha: null, // sha atual de data.json no GitHub
    mes: mesAtual(),
    editandoId: null,
    salvando: false
  };

  function mesAtual() {
    var agora = new Date();
    return (
      agora.getFullYear() +
      "-" +
      String(agora.getMonth() + 1).padStart(2, "0")
    );
  }

  function dataDeHoje() {
    var agora = new Date();
    return (
      agora.getFullYear() +
      "-" +
      String(agora.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(agora.getDate()).padStart(2, "0")
    );
  }

  function el(id) {
    return document.getElementById(id);
  }

  function escaparHtml(texto) {
    return String(texto == null ? "" : texto)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  var statusTimeout = null;
  function mostrarStatus(mensagem, ehErro, manter) {
    var caixa = el("status");
    caixa.textContent = mensagem;
    caixa.className = "status" + (ehErro ? " erro" : "");
    caixa.hidden = false;
    if (statusTimeout) clearTimeout(statusTimeout);
    if (!manter) {
      statusTimeout = setTimeout(function () {
        caixa.hidden = true;
      }, ehErro ? 7000 : 3500);
    }
  }

  /* ----- API do GitHub ----- */

  function urlArquivo() {
    return (
      "https://api.github.com/repos/" +
      GITHUB_OWNER +
      "/" +
      GITHUB_REPO_DADOS +
      "/contents/" +
      GITHUB_ARQUIVO
    );
  }

  function cabecalhos() {
    return {
      Authorization: "Bearer " + estado.token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
  }

  function erroAmigavel(status) {
    if (status === 401) {
      return "Token inválido ou expirado. Gere um novo token e tente de novo.";
    }
    if (status === 403) {
      return "Acesso negado pelo GitHub. Confira se o token tem permissão Contents: Read and write no repositório de dados.";
    }
    if (status === 404) {
      return "Repositório ou arquivo data.json não encontrado — ou o token não tem acesso a ele. Confira se o token foi gerado para o repositório controle-financeiro-dados.";
    }
    return "O GitHub respondeu com erro " + status + ". Tente novamente em instantes.";
  }

  function carregarDados() {
    return fetch(urlArquivo() + "?ref=" + GITHUB_BRANCH, {
      headers: cabecalhos()
    }).then(function (resposta) {
      if (!resposta.ok) {
        var erro = new Error(erroAmigavel(resposta.status));
        erro.status = resposta.status;
        throw erro;
      }
      return resposta.json();
    }).then(function (json) {
      estado.sha = json.sha;
      estado.dados = JSON.parse(base64ParaTexto(json.content));
      if (!estado.dados.transactions) estado.dados.transactions = [];
      if (!estado.dados.budgets) estado.dados.budgets = {};
      if (!estado.dados.nextId) {
        estado.dados.nextId =
          estado.dados.transactions.reduce(function (maior, t) {
            return Math.max(maior, t.id || 0);
          }, 0) + 1;
      }
    });
  }

  // Salva uma cópia alterada dos dados. Só confirma no estado local depois
  // que o GitHub aceita; em conflito, recarrega e avisa sem sobrescrever.
  function salvarDados(novosDados, mensagemCommit) {
    if (estado.salvando) return Promise.reject(new Error("Já existe um salvamento em andamento."));
    estado.salvando = true;
    mostrarStatus("Salvando no GitHub...", false, true);
    atualizarBotoesSalvar();

    var corpo = {
      message: mensagemCommit,
      content: textoParaBase64(JSON.stringify(novosDados, null, 2) + "\n"),
      sha: estado.sha,
      branch: GITHUB_BRANCH
    };

    return fetch(urlArquivo(), {
      method: "PUT",
      headers: Object.assign(
        { "Content-Type": "application/json" },
        cabecalhos()
      ),
      body: JSON.stringify(corpo)
    })
      .then(function (resposta) {
        if (resposta.status === 409 || resposta.status === 422) {
          return carregarDados()
            .catch(function () {})
            .then(function () {
              renderizar();
              var erro = new Error(
                "Os dados foram alterados em outro lugar e recarreguei a versão mais recente. Confira e faça a alteração de novo — nada foi sobrescrito."
              );
              erro.conflito = true;
              throw erro;
            });
        }
        if (!resposta.ok) {
          throw new Error(erroAmigavel(resposta.status));
        }
        return resposta.json();
      })
      .then(function (json) {
        estado.dados = novosDados;
        if (json && json.content && json.content.sha) {
          estado.sha = json.content.sha;
        }
        mostrarStatus("Salvo no GitHub.");
        renderizar();
      })
      .catch(function (erro) {
        mostrarStatus(erro.message || "Não foi possível salvar.", true);
        throw erro;
      })
      .finally(function () {
        estado.salvando = false;
        atualizarBotoesSalvar();
      });
  }

  function clonarDados() {
    return JSON.parse(JSON.stringify(estado.dados));
  }

  function atualizarBotoesSalvar() {
    ["btn-novo", "btn-definir-orcamento", "btn-remover-orcamento", "btn-salvar"].forEach(
      function (id) {
        var botao = el(id);
        if (botao) botao.disabled = estado.salvando;
      }
    );
  }

  /* ----- Renderização ----- */

  function formatarData(data) {
    var partes = String(data || "").split("-");
    if (partes.length !== 3) return data || "";
    return partes[2] + "/" + partes[1] + "/" + partes[0];
  }

  function valoresUnicos(campo) {
    var vistos = {};
    estado.dados.transactions.forEach(function (t) {
      if (t[campo]) vistos[t[campo]] = true;
    });
    return Object.keys(vistos).sort(function (a, b) {
      return a.localeCompare(b, "pt-BR");
    });
  }

  function preencherSelect(select, valores, rotuloVazio) {
    var atual = select.value;
    select.innerHTML =
      '<option value="">' + escaparHtml(rotuloVazio) + "</option>" +
      valores
        .map(function (v) {
          return '<option value="' + escaparHtml(v) + '">' + escaparHtml(v) + "</option>";
        })
        .join("");
    if (valores.indexOf(atual) !== -1) select.value = atual;
  }

  function renderizar() {
    if (!estado.dados) return;
    el("campo-mes").value = estado.mes;

    var resumo = resumirMes(estado.dados.transactions, estado.mes);
    el("valor-saldo").textContent = formatarBRL(resumo.saldoCents);
    el("valor-receitas").textContent = formatarBRL(resumo.receitasCents);
    el("valor-avista").textContent = formatarBRL(resumo.despesasAvistaCents);
    el("valor-cartao").textContent = formatarBRL(resumo.despesasCartaoCents);

    renderizarOrcamento(resumo);
    preencherSelect(el("filtro-categoria"), valoresUnicos("category"), "Todas");
    preencherSelect(el("filtro-pagamento"), valoresUnicos("paymentMethod"), "Todas");
    el("lista-categorias").innerHTML = valoresUnicos("category")
      .map(function (c) {
        return '<option value="' + escaparHtml(c) + '">';
      })
      .join("");
    renderizarLista();
  }

  function renderizarOrcamento(resumo) {
    var orcamento = estado.dados.budgets[estado.mes];
    var texto = el("texto-orcamento");
    var barra = el("barra-orcamento");
    el("btn-remover-orcamento").hidden = orcamento == null;
    el("btn-definir-orcamento").textContent =
      orcamento == null ? "Definir" : "Alterar";
    if (orcamento == null) {
      texto.textContent = "Nenhum orçamento definido para este mês.";
      barra.hidden = true;
      return;
    }
    var gasto = resumo.despesasTotalCents;
    var percentual = orcamento > 0 ? Math.round((gasto / orcamento) * 100) : 0;
    var restante = orcamento - gasto;
    texto.textContent =
      "Despesas de " + formatarBRL(gasto) + " de " + formatarBRL(orcamento) +
      " (" + percentual + "%). " +
      (restante >= 0
        ? "Restam " + formatarBRL(restante) + "."
        : "Estourou em " + formatarBRL(-restante) + ".");
    barra.hidden = false;
    var preenchimento = el("barra-orcamento-preenchimento");
    preenchimento.style.width = Math.min(100, percentual) + "%";
    preenchimento.className =
      "barra-preenchimento" + (gasto > orcamento ? " estourou" : "");
  }

  function renderizarLista() {
    var doMes = transacoesDoMes(estado.dados.transactions, estado.mes);
    var filtradas = filtrarTransacoes(doMes, {
      busca: el("filtro-busca").value,
      kind: el("filtro-kind").value,
      categoria: el("filtro-categoria").value,
      pagamento: el("filtro-pagamento").value
    }).sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (b.id || 0) - (a.id || 0);
    });

    el("lista-vazia").hidden = filtradas.length > 0;
    el("lista-lancamentos").innerHTML = filtradas
      .map(function (t) {
        var ehReceita = t.kind === "income";
        var sinal = ehReceita ? "+" : "−";
        var parcela = ehCartaoCredito(t.paymentMethod)
          ? infoParcelamento(t)
          : null;
        var html =
          '<li class="item">' +
          '<div class="item-info">' +
          '<div class="item-descricao">' + escaparHtml(t.description) + "</div>";

        if (parcela) {
          html +=
            '<div class="parcelamento">Parcela ' + parcela.rotulo +
            " · " + parcela.texto +
            '<div class="barra"><div class="barra-preenchimento" style="width:' +
            parcela.percentual + '%"></div></div></div>';
        }

        html +=
          '<div class="item-meta">' +
          formatarData(t.date) +
          (t.category ? " · " + escaparHtml(t.category) : "") +
          (t.paymentMethod ? " · " + escaparHtml(t.paymentMethod) : "") +
          "</div>";

        if (t.notes) {
          html += '<div class="item-notas">' + escaparHtml(t.notes) + "</div>";
        }

        html +=
          "</div>" +
          '<div class="item-valor ' + (ehReceita ? "receita" : "despesa") + '">' +
          sinal + " " + formatarBRL(t.amountCents) +
          "</div>" +
          '<div class="item-acoes">' +
          '<button class="btn" type="button" data-acao="editar" data-id="' + t.id + '">Editar</button>' +
          '<button class="btn btn-perigo" type="button" data-acao="excluir" data-id="' + t.id + '">Excluir</button>' +
          "</div></li>";
        return html;
      })
      .join("");
  }

  /* ----- Formulário de lançamento ----- */

  function atualizarVisibilidadeParcelas() {
    var mostrar =
      el("campo-kind").value === "expense" &&
      el("campo-pagamento").value === "Cartão de crédito";
    el("grupo-parcelas").hidden = !mostrar;
    el("campo-pagamento-outro").hidden =
      el("campo-pagamento").value !== "__outro__";
  }

  function abrirFormulario(transacao) {
    estado.editandoId = transacao ? transacao.id : null;
    el("modal-titulo").textContent = transacao
      ? "Editar lançamento"
      : "Novo lançamento";
    el("erro-formulario").hidden = true;
    el("campo-kind").value = transacao ? transacao.kind : "expense";
    el("campo-descricao").value = transacao ? transacao.description : "";
    el("campo-valor").value = transacao
      ? formatarCentavosParaCampo(transacao.amountCents)
      : "";
    el("campo-categoria").value = transacao ? transacao.category || "" : "";
    var formas = ["Pix", "Dinheiro", "Débito em conta", "Cartão de crédito"];
    if (transacao && formas.indexOf(transacao.paymentMethod) === -1) {
      el("campo-pagamento").value = "__outro__";
      el("campo-pagamento-outro").value = transacao.paymentMethod || "";
    } else {
      el("campo-pagamento").value = transacao
        ? transacao.paymentMethod
        : "Pix";
      el("campo-pagamento-outro").value = "";
    }
    el("campo-data").value = transacao
      ? transacao.date
      : estado.mes === mesAtual()
        ? dataDeHoje()
        : estado.mes + "-01";
    el("campo-parcela-atual").value =
      transacao && transacao.installmentCurrent
        ? transacao.installmentCurrent
        : "";
    el("campo-parcela-total").value =
      transacao && transacao.installmentTotal
        ? transacao.installmentTotal
        : "";
    el("campo-notas").value = transacao ? transacao.notes || "" : "";
    atualizarVisibilidadeParcelas();
    el("modal").hidden = false;
    el("campo-descricao").focus();
  }

  function fecharFormulario() {
    el("modal").hidden = true;
    estado.editandoId = null;
  }

  function erroFormulario(mensagem) {
    var caixa = el("erro-formulario");
    caixa.textContent = mensagem;
    caixa.hidden = false;
  }

  function salvarFormulario(evento) {
    evento.preventDefault();
    var descricao = el("campo-descricao").value.trim();
    var centavos = parseValorParaCentavos(el("campo-valor").value);
    var data = el("campo-data").value;
    var kind = el("campo-kind").value;
    var pagamento =
      el("campo-pagamento").value === "__outro__"
        ? el("campo-pagamento-outro").value.trim()
        : el("campo-pagamento").value;

    if (!descricao) return erroFormulario("Informe a descrição.");
    if (centavos == null || centavos <= 0) {
      return erroFormulario("Informe um valor válido, por exemplo 123,45.");
    }
    if (!data) return erroFormulario("Informe a data.");
    if (!pagamento) return erroFormulario("Informe a forma de pagamento.");

    var parcelaAtual = null;
    var parcelaTotal = null;
    if (kind === "expense" && pagamento === "Cartão de crédito") {
      var textoAtual = el("campo-parcela-atual").value.trim();
      var textoTotal = el("campo-parcela-total").value.trim();
      if (textoAtual || textoTotal) {
        parcelaAtual = parseInt(textoAtual, 10);
        parcelaTotal = parseInt(textoTotal, 10);
        if (
          !parcelaAtual || !parcelaTotal ||
          parcelaAtual < 1 || parcelaTotal < 1 ||
          parcelaAtual > parcelaTotal
        ) {
          return erroFormulario(
            "Parcelamento inválido: informe a parcela atual e o total, com atual menor ou igual ao total (ex.: 3 de 5)."
          );
        }
      }
    }

    var novosDados = clonarDados();
    var mensagem;
    if (estado.editandoId != null) {
      var alvo = novosDados.transactions.find(function (t) {
        return t.id === estado.editandoId;
      });
      if (!alvo) return erroFormulario("Lançamento não encontrado. Recarregue a página.");
      alvo.kind = kind;
      alvo.description = descricao;
      alvo.amountCents = centavos;
      alvo.category = el("campo-categoria").value.trim();
      alvo.paymentMethod = pagamento;
      alvo.date = data;
      alvo.installmentCurrent = parcelaAtual;
      alvo.installmentTotal = parcelaTotal;
      alvo.notes = el("campo-notas").value.trim();
      mensagem = "Editar lançamento: " + descricao;
    } else {
      novosDados.transactions.push({
        id: novosDados.nextId,
        kind: kind,
        description: descricao,
        amountCents: centavos,
        category: el("campo-categoria").value.trim(),
        paymentMethod: pagamento,
        date: data,
        installmentCurrent: parcelaAtual,
        installmentTotal: parcelaTotal,
        notes: el("campo-notas").value.trim()
      });
      novosDados.nextId += 1;
      mensagem = "Adicionar lançamento: " + descricao;
    }

    salvarDados(novosDados, mensagem)
      .then(function () {
        fecharFormulario();
        estado.mes = mesDaData(data);
        renderizar();
      })
      .catch(function () {
        /* status já exibido; mantém o formulário aberto */
      });
  }

  function excluirLancamento(id) {
    var alvo = estado.dados.transactions.find(function (t) {
      return t.id === id;
    });
    if (!alvo) return;
    if (!confirm('Excluir o lançamento "' + alvo.description + '"?')) return;
    var novosDados = clonarDados();
    novosDados.transactions = novosDados.transactions.filter(function (t) {
      return t.id !== id;
    });
    salvarDados(novosDados, "Excluir lançamento: " + alvo.description).catch(
      function () {}
    );
  }

  /* ----- Orçamento ----- */

  function definirOrcamento() {
    var atual = estado.dados.budgets[estado.mes];
    var resposta = prompt(
      "Orçamento de despesas para " + estado.mes + " (em R$):",
      atual != null ? formatarCentavosParaCampo(atual) : ""
    );
    if (resposta == null) return;
    var centavos = parseValorParaCentavos(resposta);
    if (centavos == null || centavos <= 0) {
      mostrarStatus("Valor de orçamento inválido.", true);
      return;
    }
    var novosDados = clonarDados();
    novosDados.budgets[estado.mes] = centavos;
    salvarDados(novosDados, "Definir orçamento de " + estado.mes).catch(
      function () {}
    );
  }

  function removerOrcamento() {
    if (!confirm("Remover o orçamento de " + estado.mes + "?")) return;
    var novosDados = clonarDados();
    delete novosDados.budgets[estado.mes];
    salvarDados(novosDados, "Remover orçamento de " + estado.mes).catch(
      function () {}
    );
  }

  /* ----- Conexão ----- */

  function mostrarTela(conectado) {
    el("tela-conexao").hidden = conectado;
    el("tela-app").hidden = !conectado;
    el("btn-desconectar").hidden = !conectado;
  }

  function conectar(token) {
    estado.token = token;
    mostrarStatus("Conectando ao GitHub...", false, true);
    return carregarDados().then(function () {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
      el("erro-conexao").hidden = true;
      mostrarTela(true);
      renderizar();
      mostrarStatus("Conectado. Dados carregados do GitHub.");
    });
  }

  function desconectar() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    estado.token = null;
    estado.dados = null;
    estado.sha = null;
    el("campo-token").value = "";
    mostrarTela(false);
    mostrarStatus("Desconectado. O token foi apagado deste navegador.");
  }

  /* ----- Eventos e início ----- */

  function iniciar() {
    el("form-conexao").addEventListener("submit", function (evento) {
      evento.preventDefault();
      var token = el("campo-token").value.trim();
      if (!token) return;
      conectar(token).catch(function (erro) {
        var caixa = el("erro-conexao");
        caixa.textContent = erro.message;
        caixa.hidden = false;
        mostrarStatus("Não foi possível conectar.", true);
      });
    });

    el("btn-desconectar").addEventListener("click", desconectar);

    el("btn-mes-anterior").addEventListener("click", function () {
      estado.mes = deslocarMes(estado.mes, -1);
      renderizar();
    });
    el("btn-mes-seguinte").addEventListener("click", function () {
      estado.mes = deslocarMes(estado.mes, 1);
      renderizar();
    });
    el("btn-mes-hoje").addEventListener("click", function () {
      estado.mes = mesAtual();
      renderizar();
    });
    el("campo-mes").addEventListener("change", function () {
      if (el("campo-mes").value) {
        estado.mes = el("campo-mes").value;
        renderizar();
      }
    });

    ["filtro-busca", "filtro-kind", "filtro-categoria", "filtro-pagamento"].forEach(
      function (id) {
        el(id).addEventListener("input", renderizarLista);
        el(id).addEventListener("change", renderizarLista);
      }
    );

    el("btn-novo").addEventListener("click", function () {
      abrirFormulario(null);
    });
    el("btn-cancelar").addEventListener("click", fecharFormulario);
    el("modal").addEventListener("click", function (evento) {
      if (evento.target === el("modal")) fecharFormulario();
    });
    el("form-lancamento").addEventListener("submit", salvarFormulario);
    el("campo-kind").addEventListener("change", atualizarVisibilidadeParcelas);
    el("campo-pagamento").addEventListener("change", atualizarVisibilidadeParcelas);

    el("lista-lancamentos").addEventListener("click", function (evento) {
      var botao = evento.target.closest("button[data-acao]");
      if (!botao) return;
      var id = parseInt(botao.getAttribute("data-id"), 10);
      if (botao.getAttribute("data-acao") === "editar") {
        var alvo = estado.dados.transactions.find(function (t) {
          return t.id === id;
        });
        if (alvo) abrirFormulario(alvo);
      } else if (botao.getAttribute("data-acao") === "excluir") {
        excluirLancamento(id);
      }
    });

    el("btn-definir-orcamento").addEventListener("click", definirOrcamento);
    el("btn-remover-orcamento").addEventListener("click", removerOrcamento);

    var tokenSalvo = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (tokenSalvo) {
      conectar(tokenSalvo).catch(function (erro) {
        mostrarTela(false);
        var caixa = el("erro-conexao");
        caixa.textContent =
          erro.message + " Se o token expirou, gere um novo e conecte de novo.";
        caixa.hidden = false;
      });
    } else {
      mostrarTela(false);
    }
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(function () {
      /* sem service worker o app continua funcionando no navegador */
    });
  }

  document.addEventListener("DOMContentLoaded", iniciar);
}
