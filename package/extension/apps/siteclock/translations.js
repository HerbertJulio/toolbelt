// SiteClock interface in Portuguese (Brazil). English text is the key; see core/i18n.js.
// Covers the app card, the popup, the limit and focus screens and the toast on pages, and the service worker messages.

HubI18n.add("pt", {
  // ---------- App card ----------
  "How much time you spend on each site, with daily limits and focus sessions. Nothing leaves your computer.":
    "Quanto tempo você passa em cada site, com limites diários e sessões de foco. Nada sai do seu computador.",

  // ---------- Durations ----------
  "less than 1 min": "menos de 1 min",
  "{m} min": "{m} min",
  "{h} h {m} min": "{h} h {m} min",
  "{h} h": "{h} h",

  // ---------- Popup: header and tabs ----------
  "Your time per site, only on this computer": "Seu tempo por site, só neste computador",
  "Views": "Telas",
  "Today": "Hoje",
  "Week": "Semana",
  "Limits": "Limites",
  "Settings": "Ajustes",

  // ---------- Popup: Today ----------
  "Tracking is paused. No time is being counted.": "A contagem está pausada. Nenhum tempo está sendo contado.",
  "Resume": "Retomar",
  "Active time today": "Tempo ativo hoje",
  "Top sites": "Sites mais usados",
  "Nothing yet today. Sites show up here as you use them.": "Nada ainda hoje. Os sites aparecem aqui conforme você usa.",
  "Other (1 site)": "Outros (1 site)",
  "Other ({n} sites)": "Outros ({n} sites)",
  "Not tracked": "Não contado",
  "SiteClock does not count time on this site.": "O SiteClock não conta o tempo neste site.",
  "Track this site": "Contar este site",
  "SiteClock counts time on this site again.": "O SiteClock voltou a contar o tempo neste site.",
  "Limit ignored for today.": "Limite ignorado hoje.",
  "{used} of {limit} min used today": "{used} de {limit} min usados hoje",
  "Limit this site": "Limitar este site",
  "Change limit": "Mudar limite",
  "Don't track this site": "Não contar este site",
  "SiteClock no longer counts time on this site. Its recorded time was deleted.":
    "O SiteClock não conta mais o tempo neste site. O tempo já registrado foi apagado.",
  "Daily limit": "Limite diário",
  "Limit saved: {n} min a day.": "Limite salvo: {n} min por dia.",
  "Remove limit": "Remover limite",
  "Limit removed.": "Limite removido.",

  // ---------- Popup: focus session ----------
  "Focus session": "Sessão de foco",
  "Ends at {time}": "Termina às {time}",
  "Holding back 1 distracting site.": "Segurando 1 site que distrai.",
  "Holding back {n} distracting sites.": "Segurando {n} sites que distraem.",
  "End session": "Encerrar sessão",
  "Session ended.": "Sessão encerrada.",
  "This week: 1 session, {time}": "Nesta semana: 1 sessão, {time}",
  "This week: {n} sessions, {time}": "Nesta semana: {n} sessões, {time}",
  "Holds back 1 distracting site while it runs.": "Segura 1 site que distrai enquanto durar.",
  "Holds back {n} distracting sites while it runs.": "Segura {n} sites que distraem enquanto durar.",
  "No distracting sites yet.": "Nenhum site que distrai ainda.",
  "Edit list": "Editar lista",
  "Choose sites": "Escolher sites",
  "Custom": "Outro",
  "Session length in minutes": "Duração da sessão em minutos",
  "Start session": "Começar sessão",

  // ---------- Popup: Week ----------
  "Daily average": "Média por dia",
  "Last 7 days": "Últimos 7 dias",
  "No time recorded on this day.": "Nenhum tempo registrado neste dia.",
  "Top sites this week": "Sites mais usados na semana",
  "No time recorded in the last 7 days.": "Nenhum tempo registrado nos últimos 7 dias.",

  // ---------- Popup: Limits ----------
  "Daily limits": "Limites diários",
  "No limits yet. When a site reaches its limit, SiteClock shows a pause screen. You can always continue.":
    "Nenhum limite ainda. Quando um site chega ao limite, o SiteClock mostra uma tela de pausa. Você sempre pode continuar.",
  "Site": "Site",
  "example.com": "exemplo.com.br",
  "Minutes per day": "Minutos por dia",
  "Minutes per day on {host}": "Minutos por dia em {host}",
  "Remove the limit on {host}": "Remover o limite de {host}",
  "Add": "Adicionar",
  "Limit saved.": "Limite salvo.",
  "Distracting sites": "Sites que distraem",
  "Held back during focus sessions.": "Ficam segurados durante as sessões de foco.",
  "None yet. Pick from the suggestions or add any site.": "Nenhum ainda. Escolha nas sugestões ou adicione qualquer site.",
  "Suggestions": "Sugestões",
  "Add a site": "Adicionar um site",
  "Add a distracting site": "Adicionar um site que distrai",
  "Remove": "Remover",
  "Remove {host}": "Remover {host}",
  "Add {host}": "Adicionar {host}",

  // ---------- Popup: Settings ----------
  "Track time": "Contar tempo",
  "Counts only while you use a page or watch a video on it.": "Conta só enquanto você usa a página ou assiste a um vídeo nela.",
  "Keep data for": "Guardar dados por",
  "7 days": "7 dias",
  "14 days": "14 dias",
  "35 days": "35 dias",
  "Sites never tracked": "Sites nunca contados",
  "Time is not counted on these sites, and the time already recorded for them is deleted.":
    "O tempo nestes sites não é contado, e o tempo já registrado para eles é apagado.",
  "bank.com": "seubanco.com.br",
  "Site to never track": "Site para nunca contar",
  "Track this site again": "Voltar a contar este site",
  "Track {host} again": "Voltar a contar {host}",
  "Data": "Dados",
  "Time history and focus stats.": "Histórico de tempo e estatísticas de foco.",
  "Delete all data": "Apagar todos os dados",
  "Delete the time history and focus stats? Limits and site lists stay.":
    "Apagar o histórico de tempo e as estatísticas de foco? Os limites e as listas de sites continuam.",
  "Yes, delete": "Sim, apagar",
  "Cancel": "Cancelar",
  "Only site names and minutes are stored, in this browser. Nothing is sent anywhere.":
    "Só os nomes dos sites e os minutos ficam guardados, neste navegador. Nada é enviado para lugar nenhum.",
  "Tracking is on.": "A contagem está ligada.",
  "Tracking is paused.": "A contagem está pausada.",
  "Saved.": "Salvo.",
  "All time data was deleted.": "Todos os dados de tempo foram apagados.",
  "SiteClock did not respond. Close this popup and open it again.": "O SiteClock não respondeu. Feche esta janela e abra de novo.",

  // ---------- Limit and focus screens, toast (on pages) ----------
  "{minutes} min on {host} today": "{minutes} min em {host} hoje",
  "You set a limit of {limit} min for this site.": "Você definiu um limite de {limit} min para este site.",
  "Close tab": "Fechar aba",
  "5 more minutes": "Mais 5 minutos",
  "{n} of 2 left today": "{n} de 2 restantes hoje",
  "None left today": "Nenhum restante hoje",
  "Ignore limit today": "Ignorar o limite hoje",
  "Focus session: {m} min left": "Sessão de foco: faltam {m} min",
  "{host} is on your distracting list. It opens again when the session ends.":
    "{host} está na sua lista de sites que distraem. Ele abre de novo quando a sessão terminar.",
  "End the session": "Encerrar a sessão",
  "{n} min left on {host} today": "Faltam {n} min em {host} hoje",
  "Dismiss": "Dispensar",

  // ---------- Service worker messages and notification ----------
  "Focus session done: {minutes} min": "Sessão de foco concluída: {minutes} min",
  "Your distracting sites are open again.": "Seus sites que distraem estão liberados de novo.",
  "SiteClock is turned off.": "O SiteClock está desligado.",
  "Enter a site name like example.com.": "Digite o nome de um site, como exemplo.com.br.",
  "Choose a limit between 1 and 1440 minutes.": "Escolha um limite entre 1 e 1440 minutos.",
  "Choose a session between 5 and 180 minutes.": "Escolha uma sessão entre 5 e 180 minutos.",
  "This site has no limit today.": "Este site não tem limite hoje.",
  "No more 5-minute extensions today.": "Não há mais extensões de 5 minutos hoje.",
  "Request refused.": "Pedido recusado.",
  "Unknown command.": "Comando desconhecido.",
  "Something went wrong.": "Algo deu errado."
});
