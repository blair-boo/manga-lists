/*
 * Favorito (bookmarklet) do Novel Updates. Roda na página da série já aberta
 * pela usuária: o Cloudflare do site bloqueia servidores, mas não o navegador
 * dela. Só lê a página e abre o app com os dados crus em /importar-novel#d=...
 *
 * Toda a interpretação (status, títulos, nomes) fica no app
 * (src/lib/novelUpdatesImport.ts), pra que mudar uma regra não obrigue a
 * reinstalar o favorito. Importado com ?raw por src/lib/favoritoNovelUpdates.ts,
 * que troca __APP_URL__ pelo endereço do app: não pode usar import.
 */
(async function () {
  try {
    var LIMITE_CAPA = 500000;

    function el(seletor) {
      return document.querySelector(seletor);
    }
    function meta(nome) {
      var m = el('meta[property="' + nome + '"]');
      return m ? (m.getAttribute('content') || '').trim() : '';
    }
    /* Texto do elemento com cada <br> virando quebra de linha. */
    function texto(no) {
      if (!no) return '';
      var copia = no.cloneNode(true);
      copia.querySelectorAll('br').forEach(function (br) {
        br.replaceWith('\n');
      });
      return copia.textContent
        .split('\n')
        .map(function (l) { return l.replace(/\s+/g, ' ').trim(); })
        .filter(Boolean)
        .join('\n');
    }
    function linhas(seletor) {
      return texto(el(seletor)).split('\n').filter(Boolean);
    }
    function links(seletor) {
      return Array.from(document.querySelectorAll(seletor + ' a'))
        .map(function (a) { return a.textContent.replace(/\s+/g, ' ').trim(); })
        .filter(Boolean);
    }

    var titulo = texto(el('.seriestitlenu')) || meta('og:title');
    if (!/(^|\.)novelupdates\.com$/.test(location.hostname) || !/^\/series\/[^/]+/.test(location.pathname) || !titulo) {
      alert('Open the page of a series on Novel Updates and try again.');
      return;
    }

    var descricao = el('#editdescription');
    var paragrafos = descricao ? Array.from(descricao.querySelectorAll('p')).map(texto).filter(Boolean) : [];
    var imagem = el('.seriesimg img');

    var dados = {
      v: 1,
      url: location.origin + location.pathname,
      titulo: titulo,
      associados: linhas('#editassociated'),
      autores: links('#showauthors'),
      artistas: links('#showartists'),
      ano: texto(el('#edityear')),
      status: linhas('#editstatus'),
      generos: links('#seriesgenre'),
      tags: links('#showtags'),
      sinopse: paragrafos.length ? paragrafos.join('\n\n') : texto(descricao),
      capaUrl: (imagem && imagem.src) || meta('og:image') || null,
      capaBase64: null
    };

    /* A imagem fica em outro endereço (cdn), que pode recusar a leitura: aí o
       app tenta pelo image-proxy e, por último, pelo envio manual. */
    if (dados.capaUrl) {
      try {
        var resposta = await fetch(dados.capaUrl);
        var blob = resposta.ok ? await resposta.blob() : null;
        if (blob && /^image\//.test(blob.type) && blob.size <= LIMITE_CAPA) {
          dados.capaBase64 = await new Promise(function (resolve) {
            var leitor = new FileReader();
            leitor.onload = function () { resolve(leitor.result); };
            leitor.onerror = function () { resolve(null); };
            leitor.readAsDataURL(blob);
          });
        }
      } catch { /* segue sem a capa embutida */ }
    }

    var binario = '';
    new TextEncoder().encode(JSON.stringify(dados)).forEach(function (b) {
      binario += String.fromCharCode(b);
    });
    var pacote = btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    location.href = '__APP_URL__importar-novel#d=' + pacote;
  } catch (e) {
    alert('Bookmarklet error: ' + ((e && e.message) || e));
  }
})();
