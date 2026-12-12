// PriceTrail interface in Portuguese (Brazil). English text is the key; see core/i18n.js.
// Covers the price card on product pages, the popup, other stores, older prices and the service worker messages.

HubI18n.add("pt", {
  // ---------- Verdicts and reasons ----------
  "Good price": "Preço bom",
  "Normal price": "Preço normal",
  "High price": "Preço alto",
  "Tracking": "Acompanhando",
  "Tracking since {date}": "Acompanhando desde {date}",
  "Lowest price seen since {date}": "Menor preço visto desde {date}",
  "{pct}% above the lowest price seen": "{pct}% acima do menor preço visto",
  "{pct}% above the average price": "{pct}% acima do preço médio",

  // ---------- Discount check and data source ----------
  "Discount looks inflated": "Desconto parece inflado",
  "The 'was' price ({was}) never appeared in your history since {date}. Highest seen: {max}.":
    "O preço 'de' ({was}) nunca apareceu no seu histórico desde {date}. Maior preço visto: {max}.",
  "The price went up on {date} and came back down: this 'discount' only brings it back to {price}.":
    "O preço subiu em {date} e voltou a cair: este 'desconto' só traz o preço de volta a {price}.",
  "Prices seen by PriceTrail on this computer since {date}": "Preços vistos pelo PriceTrail neste computador desde {date}",
  "This store blocks automatic checks. The price updates when you open the product page.":
    "Esta loja bloqueia conferências automáticas. O preço é atualizado quando você abre a página do produto.",

  // ---------- Price card and detail view ----------
  "Show price history": "Ver histórico de preços",
  "Hide for this page": "Ocultar nesta página",
  "Close": "Fechar",
  "Price history": "Histórico de preços",
  "Lowest": "Menor",
  "Average": "Média",
  "Highest": "Maior",
  "Notify me when the price drops": "Avisar quando o preço baixar",
  "Only below": "Só abaixo de",
  "Target price": "Preço-alvo",
  "Type a valid price.": "Digite um preço válido.",
  "PriceTrail checks the price every few hours and notifies you when it drops.": "O PriceTrail confere o preço a cada poucas horas e avisa você quando ele baixar.",
  "PriceTrail did not respond.": "O PriceTrail não respondeu.",
  "PriceTrail was reloaded.": "O PriceTrail foi recarregado.",

  // ---------- Popup ----------
  "Price history for any store": "Histórico de preços de qualquer loja",
  "1 product followed": "1 produto seguido",
  "{n} products followed": "{n} produtos seguidos",
  "Settings": "Ajustes",
  "Following": "Seguindo",
  "Recently seen": "Vistos recentemente",
  "No prices yet": "Nenhum preço ainda",
  "PriceTrail records the price each time you open a product page in any store, so you can tell whether today's price is a good one.":
    "O PriceTrail registra o preço toda vez que você abre a página de um produto em qualquer loja, para você saber se o preço de hoje está bom.",
  "Want an alert? Turn on “Notify me when the price drops” on the price card that shows up on the product page.":
    "Quer um aviso? Ligue “Avisar quando o preço baixar” no cartão de preço que aparece na página do produto.",
  "All products": "Todos os produtos",
  "Open product": "Abrir produto",
  "Check now": "Conferir agora",
  "Checking…": "Consultando…",
  "Remove": "Remover",
  "Cancel": "Cancelar",
  "Remove this product and its price history?": "Remover este produto e o histórico de preços dele?",
  "Last seen {time}": "Visto {time}",
  "Last checked {time}": "Conferido {time}",
  "Price updated.": "Preço atualizado.",
  "Product removed.": "Produto removido.",
  "You'll get a notification when the price drops.": "Você vai receber um aviso quando o preço baixar.",
  "You'll get a notification when the price goes below {price}.": "Você vai receber um aviso quando o preço ficar abaixo de {price}.",
  "You won't get notifications for this product.": "Você não vai mais receber avisos deste produto.",
  "PriceTrail did not respond. Close this popup and open it again.": "O PriceTrail não respondeu. Feche esta janela e abra de novo.",

  // ---------- Settings ----------
  "Check followed products": "Conferir produtos seguidos",
  "Every hour": "A cada hora",
  "Every 3 hours": "A cada 3 horas",
  "Every 6 hours": "A cada 6 horas",
  "Every 12 hours": "A cada 12 horas",
  "Once a day": "Uma vez por dia",
  "Show the price card on product pages": "Mostrar o cartão de preço nas páginas de produto",
  "A small price tag in the corner of the page. Click it to see the history.": "Uma pequena etiqueta de preço no canto da página. Clique nela para ver o histórico.",
  "History": "Histórico",
  "Delete all price history": "Apagar todo o histórico de preços",
  "Removes every product and price PriceTrail recorded.": "Remove todos os produtos e preços que o PriceTrail registrou.",
  "Removes the 1 product PriceTrail recorded.": "Remove o produto que o PriceTrail registrou.",
  "Removes the {n} products PriceTrail recorded.": "Remove os {n} produtos que o PriceTrail registrou.",
  "Delete": "Apagar",
  "Delete all": "Apagar tudo",
  "Delete the price history of 1 product? This can't be undone.": "Apagar o histórico de preços de 1 produto? Não dá para desfazer.",
  "Delete the price history of all {n} products? This can't be undone.": "Apagar o histórico de preços de todos os {n} produtos? Não dá para desfazer.",
  "Settings saved.": "Ajustes salvos.",
  "Price history deleted.": "Histórico de preços apagado.",

  // ---------- Other stores ----------
  "Other stores": "Outras lojas",
  "Looking in other stores…": "Procurando em outras lojas…",
  "Not found in other stores": "Não encontrado em outras lojas",
  "The other stores did not answer. PriceTrail tries again the next time you open this page.":
    "As outras lojas não responderam. O PriceTrail tenta de novo na próxima vez que você abrir esta página.",
  "Same price": "Mesmo preço",
  "{amount} cheaper": "{amount} mais barato",
  "{amount} more expensive": "{amount} mais caro",
  "Similar products": "Produtos parecidos",
  "Not the same item: check the details before you buy.": "Não é o mesmo item: confira os detalhes antes de comprar.",
  "Prices from each store's search, Pix price when shown.": "Preços da busca de cada loja, no Pix quando a loja mostra.",
  "Searched {time}. Prices from each store's search, Pix price when shown.": "Busca feita {time}. Preços da busca de cada loja, no Pix quando a loja mostra.",
  "Compare prices in other stores": "Comparar preços em outras lojas",
  "When you open a product page, PriceTrail looks for the same product in the stores below. The search words go only to those stores.":
    "Quando você abre a página de um produto, o PriceTrail procura o mesmo produto nas lojas abaixo. As palavras da busca vão só para essas lojas.",
  "Magazine Luiza only answers after you open its site once in this browser.": "A Magazine Luiza só responde depois que você abre o site dela uma vez neste navegador.",
  "Store comparison is turned off.": "A comparação com outras lojas está desligada.",

  // ---------- Older prices (Internet Archive) ----------
  "Older prices": "Preços antigos",
  "Look up older prices in the Internet Archive": "Buscar preços antigos no Internet Archive",
  "For products with little history, PriceTrail reads up to 24 copies of the product page from the last 12 months, saved by the Internet Archive (web.archive.org), once per product.":
    "Para produtos com pouco histórico, o PriceTrail lê até 24 cópias da página do produto dos últimos 12 meses, guardadas pelo Internet Archive (web.archive.org), uma vez por produto.",
  "Looking for older prices in the Internet Archive…": "Procurando preços antigos no Internet Archive…",
  "1 older price from the Internet Archive ({date})": "1 preço antigo do Internet Archive ({date})",
  "{n} older prices from the Internet Archive ({from} – {to})": "{n} preços antigos do Internet Archive ({from} – {to})",
  "The Internet Archive has no older prices for this page.": "O Internet Archive não tem preços antigos desta página.",
  "Load older prices from the Internet Archive": "Buscar preços antigos no Internet Archive",
  "Looking for older prices…": "Procurando preços antigos…",
  "The Internet Archive did not answer. Try again later.": "O Internet Archive não respondeu. Tente de novo mais tarde.",
  "The 'was' price ({was}) never appeared in the price history since {date}, Internet Archive copies included. Highest seen: {max}.":
    "O preço 'de' ({was}) nunca apareceu no histórico de preços desde {date}, contando as cópias do Internet Archive. Maior preço visto: {max}.",

  // ---------- Service worker: notifications and messages ----------
  "Price dropped: {title}": "O preço baixou: {title}",
  "{before} → {after} at {store}": "{before} → {after} em {store}",
  "The store blocked the automatic check. Open the product page to update the price.": "A loja bloqueou a conferência automática. Abra a página do produto para atualizar o preço.",
  "The price was not found on the product page. Open it to update the price.": "O preço não foi encontrado na página do produto. Abra a página para atualizar o preço.",
  "The store showed the price in another currency. Open the product page to update the price.": "A loja mostrou o preço em outra moeda. Abra a página do produto para atualizar o preço.",
  "The store did not respond. PriceTrail will try again later.": "A loja não respondeu. O PriceTrail tenta de novo mais tarde.",
  "Type a valid target price.": "Digite um preço-alvo válido.",
  "This product is no longer in the history.": "Este produto não está mais no histórico.",
  "PriceTrail is turned off.": "O PriceTrail está desligado.",
  "Invalid product.": "Produto inválido.",
  "Request refused.": "Pedido recusado.",
  "Something went wrong.": "Algo deu errado."
});
