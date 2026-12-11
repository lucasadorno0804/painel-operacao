# Histórico de versões

O número segue `MAIOR.MENOR.CORREÇÃO`:

- **MAIOR** muda quando o sistema muda de tamanho. Na 1.x era só o contador da TV; na 2.x virou um painel da operação, com várias telas.
- **MENOR** sobe a cada função nova que entrou.
- **CORREÇÃO** sobe para ajustes sem função nova.

A versão 2.4.0 contou as funções entregues até ali. A partir dela, cada mudança entra neste arquivo.

## 2.6.2 — Salão no painel
- No `/painel`, o quadro de **Balcão** deu lugar ao de **Salão** (mesa + ficha). O **Delivery** passou a somar delivery + retirada no balcão, como no contador.

## 2.6.1 — Painel em uma tela (/painel)
- A tela **/tv**, que alternava, foi **removida**. No lugar entrou o **/painel**, com tudo junto: atrasos da cozinha (só delivery), pedidos feitos, delivery, balcão, meta e valor do ponto (aproximado).
- Botão "Sair do painel" (aparece ao mexer o mouse, volta ao contador) e o cursor do mouse sempre visível.
- Ao bater a meta, comemoração em tela cheia por ~10 s: "META BATIDA!", número da meta subindo, "+N acima" ao vivo e os sons. Caem os grafismos da marca (PNGs em `marca/grafismos`, fora do repositório); sem eles, cai confete. Depois a caixa da meta fica dourada com "Meta batida!". Respeita o aviso da meta dos ajustes. `?testarmeta` mostra sem esperar.
- Animações: números que rolam, cartão de pedido novo atrasado que treme, pedido pronto que é riscado e sai, e a meta pulsando quando faltam 10 ou menos. Respeita "reduzir movimento".
- Atrasos mais rápidos e sem piscar: o quadro é lido a cada 2 s e a página da Saipos recarregada a cada 15 s (`quadroSeg`), esperando os pedidos assentarem; os cartões só animam quando entram.
- Novo `celebrar-meta.js` e rota `/assets/grafismos` (lista os PNGs de `marca/grafismos`). Testes: 34.

## 2.6.0 — Painel que alterna (/tv)
- Nova tela **/tv** para a TV da cozinha: fica nos atrasos em preparo, mostra o contador com a meta por 1 minuto a cada 2 minutos e o valor do ponto por 1 minuto a cada 10 minutos. A escolha vem do relógio, então várias TVs ficam sincronizadas. Sem atrasos, mostra "Cozinha em dia".
- O valor do ponto passou a dizer que é **aproximado** ("cada ponto vale cerca de"), também em `/ponto.html`.
- A meta aparece no contador dentro do `/tv`, mesmo com o aviso da meta desligado nos ajustes (sem comemoração).
- Atrasos só de **delivery**: retirada no balcão, mesa e ficha saíram de `/atrasos`, da barra do contador e do `/tv`.
- Atrasos mais rápidos: o quadro da Saipos é lido a cada 5 s num laço próprio e a aba é recarregada a cada 20 s (`quadroSeg`), em vez de a cada 3 minutos. As telas consultam a cada 5 s.
- `atrasos.js` passou a marcar quais pedidos estão em preparo (`emPreparo`).
- Link "Painel" no menu das telas. Novos testes: 35 no total.

## 2.5.0 — Versão genérica
- O projeto passou a se chamar **Painel da operação**, sem o nome de uma loja.
- A marca virou configuração local: logo, badge e ícone na pasta `marca/`, fora do repositório. Sem ela, as telas usam uma marca neutra.
- Os exemplos dos textos, dos scripts e dos testes ficaram genéricos, e os cartões somados da TV ganharam um arquivo de exemplo.
- O pacote do `empacotar.ps1` passou a se chamar `contador.zip` e leva junto a marca da loja.

## 2.4.0 — Coletor por fontes
- Cada página da Saipos que o contador lê virou uma "fonte" (`fontes.js`), com nome, intervalo e prioridade.
- A contagem da TV é lida primeiro, em toda volta. As outras fontes só rodam na hora delas e só se sobrar tempo na volta, então uma página lenta não atrasa a TV.
- As consultas à Saipos ficam espaçadas em 3 s, para não haver bloqueio por excesso de consultas (erro 429).
- Nova tela **/coletor** (saúde do coletor): última leitura, tempo, erros e memória de cada aba.
- Correção: um erro numa leitura da Saipos não derruba mais o contador; ele fica registrado no log.

## 2.3.0 — Comissão por pontos
- Nova tela **/comissao**: valor do ponto = (total das taxas de serviço do ciclo − 30%) ÷ pontos, no ciclo de 26 a 25.
- Ver o valor não pede senha. Alterar os pontos pede o PIN. O total e o valor retido não saem do servidor.
- Nova tela **/ponto.html**: o valor do ponto animado, para exibir na TV da equipe.

## 2.2.0 — Atrasos ao vivo
- O contador lê o quadro de pedidos da Saipos e mostra os pedidos atrasados: passou do horário prometido, passou do limite da coluna, o entregador do app esperando ou o pedido parado há muito tempo.
- Nova tela **/atrasos** e uma faixa de alerta na TV.
- Menu igual em todas as telas.

## 2.1.0 — Celular e desempenho
- Telas ajustadas para o toque: botões de 44 px, campos sem zoom e cor da barra do celular.
- O cálculo dos preparos ficou de 13,5 s para 0,01 s, e o dos insumos de 0,7 s para 0,02 s, com memória dos cálculos e índices das fichas.

## 2.0.0 — Preparos da cozinha
- Nova tela **/preparos**: histórico de 3 meses lido da Saipos, previsão por dia da semana, margem de segurança, validade e quanto produzir.
- Estoque que desconta sozinho, com o aviso "acaba por volta das 20h".
- Receitas, ingredientes para separar e tudo em kg e L.

## 1.4.0 — CMV
- CMV na tela de insumos, que muda junto com os filtros.
- Promoções em que o app paga só uma parte do preço (`repasse.json`).

## 1.3.0 — Fichas extras e ajustes de consumo
- Fichas fora da planilha (`fichas-extras.json`), com o custo de cada linha.
- Combos, adicionais, itens "Diversos" com quantidade no nome, remoções ("Sem molho") e bebidas de revenda.

## 1.2.0 — Consumo de insumos
- Importação da planilha de precificação e nova tela **/insumos**, com filtros por categoria e produto.

## 1.1.0 — Categorias e produtos iguais
- Contadores por categoria na TV.
- Produtos iguais com nomes diferentes (delivery, salão, iFood) somados juntos.

## 1.0.0 — Contador na TV
- Contador de pedidos e itens vendidos lido da Saipos por um navegador escondido.
- Meta, som da meta, tela de ajustes com PIN e acesso pela rede da loja e de fora (Cloudflare).
