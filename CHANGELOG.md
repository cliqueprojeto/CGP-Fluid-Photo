# Histórico de versões

Todas as mudanças relevantes do GCP-Fluid Photo são registradas aqui.
O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [1.3.1] - 2026-12-12

### Corrigido
- Os botões dos avisos (**Atualizar agora**, **Novidades**, **Copiar detalhes**) não respondiam ao clique nem ao toque. Agora respondem, e no celular ficam maiores; tocar no aviso segura ele por mais tempo na tela.
- **Android**: a atualização pelo app segue sozinha depois que você permite instalar apps pelo GCP-Fluid Photo (antes parava com um aviso de erro).
- **Android 15 ou superior**: a janela de confirmação do Android agora abre ao atualizar (antes o sistema bloqueava e a atualização ficava parada).
- **Android**: uma tentativa de atualização interrompida não deixa mais duas janelas de confirmação na tela, e o aviso explica o passo final (tocar em Atualizar e abrir o app de novo).

## [1.3.0] - 2026-12-12

### Novidades
- **Arquivos RAW (negativo digital)**: abre e revela DNG, CR2, CR3, NEF, ARW, RAF, ORF, RW2, PEF, SRW e outros formatos crus de câmera, em resolução total, com o LibRaw embutido. As miniaturas da galeria usam a prévia guardada no arquivo, e o original nunca é regravado: a cópia editada sai em JPEG.
- **Correções de lente**: distorção, vinheta da lente, aberração cromática lateral e remoção de franjas roxas e verdes.
  - **1.062 câmeras e 1.579 perfis de lente** reais (banco de dados do lensfun), com escolha por marca e modelo e filtro pela montagem da câmera.
  - **Detecção automática** de câmera, lente, distância focal e abertura pelos dados EXIF da foto (JPEG, TIFF e RAW).
  - **Importação de perfis** `.xml` (formato lensfun) e `.lcp`, salvos para as próximas fotos.
  - Escala automática para não sobrar borda vazia depois de corrigir a distorção.
- **Nova categoria "Correções"** (retoque de retrato), com um clique e ícones próprios para cada ajuste:
  - Pele: embelezar (tudo de uma vez), pele lisa, espinhas e manchas.
  - Tom de pele: menos vermelho, clarear, bronzear, rosado, mais quente e mais frio.
  - Olhos: olhos vivos, aumentar olhos, olheiras e **cor dos olhos**.
  - Sobrancelhas (realçar e erguer), boca (**clarear dentes** e **cor dos lábios**), rosto (**afinar** e **alongar**) e nariz (**diminuir, alongar, achatar e afinar**).
  - Corpo: **emagrecer** e **engordar**; cabelo: **mudar a cor** (com IA).
  - Ferramentas à mão com pincel configurável: deformar, inflar, encolher, corretor e alisar.
  - Com uma IA de visão, olhos, nariz, boca e sobrancelhas são localizados com precisão; sem IA, o rosto é estimado pela cor da pele.
- **Camadas**: cada elemento sobre a foto vira uma camada, com miniatura, renomear, mostrar e ocultar, travar, opacidade e **16 modos de mesclagem**; reordenar arrastando, duplicar, subir e descer, mesclar abaixo, mesclar na foto e achatar; novas camadas de arquivo, da área de transferência ou da seleção.
  - **Estilo da camada**: sombra, brilho externo e contorno, com cor e tamanho.
- **Vinheta configurável** (modos Simples e Revelação): 12 prontas com miniatura da própria foto (clássica, suave, dramática, branca, cinema, holofote, luz central, sonho, miniatura, quente, fria e moldura); estilos realces, cores, tinta e desfoque; formas oval, círculo, retângulo, faixas e laterais; ponto médio, suavidade, arredondamento, proteção das luzes, ângulo, cor, **centro arrastável** e inversão.
- **Pincéis e pontas**: tamanho, dureza, fluxo e ângulo, com 6 pontas para máscaras e borracha (redonda, suave, quadrada, chata, spray e giz) e 7 para a caneta (caneta, marcador, caligrafia, pincel, lápis, spray e neon); teclas `[` e `]` mudam o tamanho e, com Shift, a dureza.
- **Remover**: mudar o céu (8 céus prontos ou uma foto sua, com harmonização de luz), remover olhos vermelhos (automático ou por clique), **inverter a remoção** (tira o assunto e mantém o fundo) e **borracha mágica** (pinte e o app remove e preenche ao soltar).
- **Trocar cor**: troca uma cor por outra (ex.: aurora verde → roxa), sem IA.
- **Assistente**: entende e executa os pedidos de edição com qualquer modelo escolhido, mesmo os que não aceitam fotos (tenta outro modelo quando um falha), e faz sozinho, sem IA, os pedidos comuns em português, inglês e espanhol (cores, céu, olhos vermelhos, fundo, girar, endireitar, retoques de retrato, vinheta e ajustes).
- **Mensagens de erro em linguagem simples**, traduzidas, com um código para o desenvolvedor (ex.: `GFP-AI-203`) e o botão **Copiar detalhes**; registro local sem chaves nem caminhos pessoais.
- **Atualizações direto no app**: o app avisa quando há versão nova, baixa, confere o SHA-256 e aplica sozinho (Windows, macOS, .deb, .rpm, Arch, AppImage e instalação do Omarchy), sem desinstalar.
- **Instaladores para todos os sistemas**: Windows (.exe), macOS Apple Silicon e Intel (.dmg), Debian/Ubuntu (.deb), Fedora/openSUSE (.rpm), Arch/Manjaro (.pacman), AppImage, Omarchy (dois cliques) e **Android** (APK assinado, para celulares, tablets e Chromebooks, em retrato e paisagem).
- **Novo ícone**: um prisma que separa a luz num espectro fluido, nas cores do tema.

### Android (celulares, tablets e Chromebooks)
- **Primeira versão para Android**, com o mesmo editor do computador: ajustes, Revelação, RAW, correções de lente, Correções de retrato, camadas, vinhetas, filtros, colagens, HQ, figurinhas, QR Code, impressão e Assistente.
- **Galeria das pastas do aparelho** (Câmera, Imagens e Downloads), montada sozinha no primeiro uso, e importação de outras pastas pelo seletor do Android.
- **Integração com o sistema**: aparece no **Abrir com** e no **Compartilhar** de outros apps (galeria, gerenciador de arquivos, navegador), salva em **Imagens/GCP-Fluid Photo**, compartilha a foto editada, envia ao **WhatsApp**, imprime e gera PDF pelo serviço de impressão do Android.
- **Toque**: pinça para zoom, arrastar para mover, deslizar para trocar de foto e toque duplo para ajustar à tela; as ferramentas de pincel e desenho respondem ao dedo e à caneta.
- **Retrato e paisagem**: no celular em pé, o painel vira uma folha na parte de baixo (toque na aba ativa para recolher); deitado e no tablet, fica ao lado da foto. Menu lateral em gaveta e menu **⋮** com compartilhar, imprimir, temas e idioma. O botão **Voltar** fecha painéis e diálogos antes de sair.
- **Chaves de IA cifradas** pelo Android Keystore, no próprio aparelho.
- **Atualização pelo próprio app**: baixa a versão nova do GitHub e instala pelo instalador do Android, conferindo assinatura, versão e SHA-256.
- Android 11 ou superior; tela de 360 px de largura em diante.

### Melhorado
- Painéis não estouram em telas menores nem nas traduções: botões quebram linha, listas e grades se reorganizam e os textos longos ficam inteiros.
- A máscara de seleção aparece com cor e contorno bem visíveis; "Borracha" virou **Desmarcar**.
- A mesma mensagem repetida substitui a anterior em vez de empilhar.
- Interface responsiva para telas de toque e janelas estreitas: barra superior em duas linhas, galeria em três colunas e diálogos em folha inferior no celular.
- **Sobre** mostra a licença, os componentes de terceiros e o link do código-fonte.

### Licença
- O projeto passa a ser distribuído sob a **GPL-3.0-or-later**. Avisos dos componentes de terceiros em [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## [1.2.0] - 2026-12-12

### Novidades
- IA apenas na nuvem, com as chaves do próprio usuário. Seleção em duas etapas (localiza e contorna), com duas tentativas em paralelo e refino das bordas pelas cores da foto.
- Preenchimento sensível ao conteúdo, sem IA.
- Revelação: 11 tipos de máscara (objeto, descrever, assunto, céu, fundo, pessoas, pincel, linear, radial, luminância e cor), com partes que somam, subtraem ou cruzam.
- Biblioteca: catálogos com nome, estrelas, bandeiras, rótulos de cor e legendas; visões em grade, mosaico, lista e comparação.
- Colagens: parede de fotos, varal com prendedores, coração e mural de cortiça; até 60 fotos.
- Gerador de QR Code com 11 tipos, estilos, logotipo e exportação em SVG.
- WhatsApp: envio rápido e figurinhas estáticas e animadas, em pacotes `.wastickers`.

## [1.1.0] - 2026-12-11

### Novidades
- Novo nome: GCP-Fluid Photo, com migração do perfil e das chaves.
- Modo Revelação: histograma, balanço de branco, curva de tons, mixer de cores, P&B, gradação, detalhe, efeitos, máscaras locais, antes/depois, copiar/colar e predefinições.
- Colagens e revistas em quadrinhos com páginas, designs, modelos salvos e exportação em PDF, CBZ ou imagens; balões, onomatopeias e letreiros.
- Emulações de filme por categoria, remoção por cor com amostra ao vivo e impressão pelo visualizador.

## [1.0.0] - 2026-12-11

### Primeira versão
- Galeria e visualizador com Abrir com, ajustes, filtros, corte e endireitamento de precisão, desenho, figurinhas, remoção de fundo, objetos, pessoas e assinaturas, assistente multimodelo, impressão, PDF, temas claro e escuro e idiomas português, inglês e espanhol.
