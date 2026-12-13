// PriceTrail interface in Portuguese (Brazil). English text is the key; see core/i18n.js.
// Covers the price card on product pages, the popup and the service worker messages and notifications.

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
