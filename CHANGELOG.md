# Histórico de versões

O número segue `MAIOR.MENOR.CORREÇÃO`:

- **MAIOR** muda quando o sistema muda de tamanho. Na 1.x era só o contador da TV; na 2.x virou um painel da operação, com várias telas.
- **MENOR** sobe a cada função nova que entrou.
- **CORREÇÃO** sobe para ajustes sem função nova.

A versão 2.4.0 contou as funções entregues até ali. A partir dela, cada mudança entra neste arquivo.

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
