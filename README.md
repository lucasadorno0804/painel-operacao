# Painel da operação

**Versão 2.6.2** · [histórico de versões](CHANGELOG.md)

Painel da operação para restaurantes que usam a **Saipos** (sistema de PDV e delivery). Ele lê os relatórios da Saipos e mostra em telas simples o que a loja precisa ver ao longo do dia:

- **na TV**, quantos pedidos saíram;
- **na cozinha**, o que produzir e o que está atrasado;
- **no escritório**, quanto custou o que foi vendido.

Ele roda num computador da loja, sem banco de dados e sem serviço pago. É um servidor Node.js que tem como única dependência o Playwright, usado para ler a Saipos.

## Telas

| Endereço | Para quem | O que mostra |
|---|---|---|
| `/` | TV do salão e da cozinha | Contador de pedidos (ou itens) ao vivo, contadores por categoria, meta com som e faixa de atrasos |
| `/painel` | TV da operação | Tudo em uma tela: atrasos da cozinha (só delivery), pedidos feitos, delivery (com balcão), salão, meta com comemoração em tela cheia (os grafismos da marca caem, se a pasta `marca/grafismos` existir) e valor do ponto (aproximado). Botão "Sair do painel" aparece ao mexer o mouse |
| `/atrasos` | Cozinha e expedição | Pedidos de delivery atrasados agora: passou do horário prometido, passou do limite da coluna, entregador do app esperando ou pedido parado |
| `/preparos` | Cozinha | Quanto produzir de cada preparo (molhos, picles, pulled pork…), estoque de agora e "acaba por volta das 20h" |
| `/insumos` | Gestão (PIN) | Consumo de insumos pelas fichas técnicas, custo e CMV, com filtro por categoria e produto |
| `/comissao` | Equipe | Valor de cada ponto da comissão; alterar os pontos pede PIN |
| `/ponto.html` | TV da equipe | O valor do ponto em tela cheia, animado |
| `/coletor` | Quem cuida do sistema | Saúde da leitura: cada página da Saipos, última leitura, tempo, erros e memória |
| `/ajustes` | Gestão (PIN) | Produtos e categorias contados, meta, período, fichas de cada produto e links de acesso |

Todas as telas funcionam no celular.

## Como funciona

```
Saipos (conta.saipos.com)
   │  navegador escondido (Chromium do Playwright, com o login salvo da loja)
   ▼
saipos.js ── fontes.js (agenda: prioridade, intervalo, espaçamento entre consultas)
   │   itens vendidos · vendas por período · quadro de pedidos · histórico diário · resumo de vendas
   ▼
server.js ── fichas.js, contagem.js, preparos.js, atrasos.js, comissao.js (as contas)
   │
   ▼
public/*.html (as telas, atualizam sozinhas)
```

- **Leitura da Saipos:** o contador abre os relatórios num Chromium escondido e lê os números que a própria tela da Saipos já carregou. Não usa token nem a API da Saipos. O login é feito uma vez por uma pessoa da loja, numa janela que abre sozinha.
- **Prioridade:** a contagem da TV é lida a cada 15 s, antes de tudo. As outras páginas só rodam quando chega a hora delas e só se sobrar tempo na volta. Entre uma consulta à Saipos e a próxima há sempre 3 s de espera.
- **Contas:** ficam em arquivos separados, sem acesso à Saipos nem a arquivos, para dar para testar.
- **Sem dados de clientes:** nome, telefone e endereço que aparecem nas telas da Saipos não são guardados nem exibidos.

## Instalar

Precisa de **Windows** e de **Node.js 18 ou mais novo**.

1. Baixe este repositório e coloque a pasta no computador da loja.
2. Clique duas vezes em `Instalar.cmd`. Ele instala as bibliotecas e o navegador do Playwright.
3. Coloque os arquivos que não vêm no repositório (veja [O que não está no repositório](#o-que-não-está-no-repositório)).
4. Clique duas vezes em `Contador.cmd`. Na primeira vez abre uma janela da Saipos: faça o login da loja nela.
5. Abra `http://localhost:3000/ajustes`, escolha o que contar e crie um PIN.

Pela linha de comando, use `npm install` e depois `npm start`.

## Marca da loja

No repositório, as telas usam uma marca neutra (`public/assets/logo-padrao.svg` e `badge-padrao.svg`). Para usar a marca da sua loja, crie a pasta `marca/` com:

| Arquivo | Onde aparece |
|---|---|
| `marca/logo.png` (ou `.svg`) | Topo de todas as telas |
| `marca/badge.png` (ou `.svg`) | Ao lado dos títulos e no ícone da aba do navegador |
| `marca/icone.ico` | Atalho da área de trabalho criado pelo `Instalar.cmd` |

O nome que aparece na TV é o título escolhido em `/ajustes`. A pasta `marca/` não vai para o repositório.

## Configuração

| Arquivo | Para que serve | Como criar |
|---|---|---|
| `config.json` | Título, meta, produtos e categorias contados, PIN, link de fora | Criado sozinho a partir do `config.example.json`; depois é mudado pela tela `/ajustes` |
| `fichas.json` | Fichas técnicas e insumos da planilha de precificação | Importe a planilha `.xlsx` em `/ajustes` |
| `fichas-extras.json` | Fichas que não estão na planilha | Copie o `fichas-extras.example.json` |
| `repasse.json` | Promoções em que o app paga só uma parte (para o CMV) | Copie o `repasse.example.json` |
| `preparos.json` | Cobertura, margem, horário da loja, validade e estoque dos preparos | Copie o `preparos.example.json`; a tela `/preparos` grava o resto |
| `comissao.json` | Desconto da comissão (30%) e pontos de cada ciclo | Copie o `comissao.example.json`; a tela `/comissao` grava os pontos |
| `public/somar-categorias.json` | Cartões da TV que somam outras categorias | Copie o `somar-categorias.example.json` |

## O que não está no repositório

Ficam só no computador da loja (ver `.gitignore`):

- **Login da Saipos** (`.saipos-perfil/`): nunca compartilhar.
- **Marca da loja** (`marca/`): logo, badge e ícone.
- **Dados da loja:** `config.json` (PIN), fichas e custos, promoções, estoque, pontos, histórico de vendas (`historico/`) e registros (`logs/`).
- **Fonte Clash Grotesk** (`public/assets/ClashGrotesk-Bold.otf`): é gratuita, mas a licença não permite redistribuir. Baixe em [fontshare.com](https://www.fontshare.com/fonts/clash-grotesk) e coloque nessa pasta. Sem ela, as telas usam outra fonte.
- **Sons da meta** (`audio/*.mp3`, `public/audio/*.mp3`): coloque os seus. Sem eles, a meta não toca som.

## Acesso e segurança

- **Neste computador** (`localhost`): tudo abre sem senha.
- **Pela rede da loja ou pelo link de fora** (Cloudflare Tunnel, opcional): as telas com custos e os ajustes pedem o PIN.
- **Telas sem dados sensíveis abrem sem PIN:** TV, atrasos, preparos e valor do ponto.

> Projeto independente: não é um produto da Saipos nem tem ligação oficial com ela. Ele só lê, com o login da própria loja, os relatórios que a loja já vê na Saipos.

## Testes

```
npm test
```

São 34 testes, com o executor de testes que já vem no Node (`node --test`). Eles cobrem as contas: consumo pelas fichas, combos e remoções, CMV, previsão e estoque dos preparos, atrasos, comissão e a agenda do coletor.

## Levar para outro computador

O `empacotar.ps1` gera o `contador.zip` com o programa, as configurações e a marca da loja, sem o login da Saipos e sem o PIN. Veja também o `LEIA-ME.txt`, o manual de uso para a equipe.

## Estrutura

```
server.js        servidor HTTP e rotas /api/*
source.js        escolhe a fonte dos números (Saipos ou simulada)
saipos.js        coletor: navegador escondido e leitura de cada página da Saipos
fontes.js        agenda das fontes do coletor
contagem.js      contagem por produto e categoria, período
grupos.js        produtos iguais com nomes diferentes
fichas.js        planilha de precificação, fichas técnicas e consumo
preparos.js      previsão, estoque e produção dos preparos
atrasos.js       pedidos atrasados no quadro da Saipos (só delivery)
comissao.js      ciclo e valor do ponto
auth.js          PIN e acesso local
tunnel.js        link de fora (Cloudflare Tunnel)
public/          telas
test/            testes
```
