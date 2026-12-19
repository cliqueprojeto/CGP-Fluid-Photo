# Histórico de versões

Todas as mudanças relevantes do GCP-Fluid Mídia são registradas aqui.
O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [2.5.11] - 2026-12-19

- **Mac Intel com Sequoia ou posterior** — renderização por software por padrão para reduzir telas pretas em drivers incompatíveis. A prévia pode exigir mais CPU. Para comparar com a aceleração, encerre o app e use `open -a "gcp-fluid-photo" --args --gcp-gpu`.
- **Desenho e elementos** — atualização de figurinhas e ícones ao terminar de carregar, inclusive quando outro painel já solicitou a imagem.
- **Android** — o editor solicita o primeiro quadro ao WebView e o botão de reprodução não dispara o menu de toque longo.
- **Editor de vídeo** — miniaturas sob demanda, no máximo duas por vez, e liberação de memória ao fechar. Durante a busca, a prévia mantém o último quadro disponível do mesmo clipe. A reprodução interrompe a espera e avisa quando não consegue decodificar um clipe.

Com a busca de atualizações ativada, use o aviso ao abrir o app. Não é necessário desinstalar. No Mac, o pacote usa assinatura ad hoc e não é notarizado pela Apple.

## [2.5.10] - 2026-12-19

**Mac exige macOS 15 Sequoia ou posterior.** Em versões anteriores, mantenha a 2.5.9 e desative a busca de atualizações nas preferências. No Mac Intel, escolha o DMG x64. Em Apple Silicon, escolha arm64. Arraste o aplicativo para Aplicativos antes de abrir. Não é preciso compilar. O pacote não é notarizado pela Apple.

- Na primeira abertura, o assistente mostra seis pastas e seus caminhos, permite testar novamente e solicitar o microfone para gravação e afinador.
- O pacote macOS recebe assinatura ad hoc durante o empacotamento. A verificação inclui a cópia do DMG e a abertura da galeria no Sequoia.
- A partir desta versão o atualizador recusa o DMG da outra arquitetura e tenta restaurar o aplicativo anterior se a troca final falhar.
- Para atualizar, abra o aplicativo com a busca de atualizações ativada e use o aviso de nova versão. O sistema pode solicitar permissão.

## [2.5.9] - 2026-12-14

### Android: vídeos do celular voltam a tocar
- O player de vídeo, o Editor de Filmes e a análise de vídeo passam a carregar o arquivo direto na página antes de tocar, o mesmo método do GCP-Video Editor. Some o aviso "Este formato de vídeo não é suportado nativamente neste aparelho" para os vídeos gravados no próprio celular.
- Aviso "Preparando o vídeo…" enquanto o arquivo é carregado.

## [2.5.8] - 2026-12-14

### Galeria, Visualizar e Editar seguem o tipo de mídia em todas as seções
- **Vídeos:** Visualizar abre o vídeo no player e Editar abre o Editor de Filmes.
- **Músicas e Músicas & Player:** Visualizar abre o player detalhado (próximas faixas, letra, cifras, áudio) e Editar abre o editor da faixa.
- **Fotos, capturas e coleções** (Todas, Recentes, Dias, Pessoas, pastas): abrem a mídia da própria seção, sem voltar para a última foto aberta em outro lugar.
- Na galeria, o topo mostra o nome da seção em vez do arquivo aberto antes.

### Editor de Filmes e Estúdio de Áudio com tudo à vista
- Botão **Painéis e layout** com nome e seta de menu.
- Ferramentas da linha do tempo e do player com o nome ao lado do ícone (Selecionar, Lâmina, Dividir, Nova cartela, Adicionar música, Marcador, Edição automática…).
- Abas da Biblioteca com o nome inteiro (Elementos, Transições, Modelos, Temas).

## [2.5.7] - 2026-12-14

### Filmes, séries e documentários com legendas e áudio à escolha
- **Botão Legendas no player de vídeo:** encontra sozinho as legendas ao lado do vídeo (.srt, .vtt, .ass) e as embutidas no próprio arquivo, e já liga a do idioma do app.
- **Buscar legenda na internet:** pesquisa pelo título (e temporada/episódio) em vários idiomas, destaca as legendas **exatas** para aquele arquivo (sincronia perfeita), indica as feitas para surdos e as de tradução automática, e salva ao lado do vídeo.
- **Ajuste de sincronia** da legenda em passos de 0,5 s e opção de abrir qualquer arquivo de legenda.
- **Faixa de áudio (dublado ou original):** vídeos com mais de um áudio mostram o botão para trocar de idioma sem sair do player.
- Configurações: escolha da pasta de filmes e séries, também em HD/SSD externo.

## [2.5.6] - 2026-12-14

### Pendrive, cartão e HD externo
- Tela nova e mais completa com dois sentidos: **Importar do dispositivo** e **Enviar para o dispositivo**.
- **Importar escolhendo pastas e arquivos**: as mídias aparecem por pasta, com caixas de seleção por pasta e por arquivo, filtro por nome, Fotos/Vídeos/Músicas e total selecionado em tamanho.
- **Enviar álbuns e músicas para o pendrive**: pela barra de seleção, pelo menu da faixa ou pelo botão no álbum. Organize como **Artista/Álbum**, pasta do álbum ou só os arquivos, confira o espaço livre antes e pule o que já estiver lá.

### Segundo plano e bandeja (computador)
- Em **Configurações**: **ao fechar, continuar em segundo plano na bandeja** (a música continua tocando) e **minimizar para a bandeja**.
- O ícone da bandeja abre o app e tem tocar/pausar, próxima, anterior e sair.

### Pastas
- Escolha em **Configurações** a pasta da **biblioteca de músicas** e a pasta de **downloads de músicas**, inclusive num HD/SSD externo ou num disco secundário.

## [2.5.5] - 2026-12-14

### Player de música
- **Equalizador de 10 bandas** sempre à vista: agora é o primeiro item da aba **Áudio** e tem botão próprio na barra do player.
- **Modos conforme a mídia**: na seção de músicas, **Galeria** mostra a biblioteca, **Visualizar** abre o player detalhado e **Editar** abre a faixa no editor do Estúdio de Áudio. Os três modos também ficam no topo do player.
- No modo **Visualizar**, a primeira aba mostra as **próximas faixas**, antes de Letra & Karaokê.
- A **capa** volta a aparecer inteira no player expandido, em qualquer tamanho de janela.
- **Mini player flutuante**: arraste para qualquer lugar da tela (a posição fica salva), ele não cobre mais a barra de status e mostra a capa, o artista e o progresso.
- **Destacar o player** (computador): abre numa janela pequena, sempre visível, que pode ir para **outro monitor** e continua tocando enquanto você usa outros programas.

### Edição
- Ao entrar em **Editar** (áudio ou vídeo), a reprodução anterior para e o editor abre direto, sem duas mídias tocando ao mesmo tempo.

### Biblioteca de músicas
- **Mover faixas para outro álbum**, uma ou várias: pelo menu, pela barra de seleção ou **arrastando as faixas sobre um álbum**, com opção de usar o artista, o ano e a capa do álbum de destino e gravar nas tags.
- Os botões de visualização (lista, tabela, capas, compacta) agora funcionam **dentro dos álbuns**.
- **Voltar** fixo e destacado no topo; botão de fechar dos diálogos maior e mais visível.

### Cifras
- Ao passar o mouse sobre um acorde, aparece o **diagrama em um cartão**; o clique abre o dicionário completo.

## [2.5.4] - 2026-12-14

### Cifras e acordes
- **Afinador por cordas** nas cifras e no editor de cifras: ouve o microfone, mostra a nota, o ponteiro em cents e diz se é para **apertar ou afrouxar**; reconhece a corda sozinho (ou escolha a corda) e marca cada corda afinada.
- Instrumentos e afinações: **violão/guitarra** (padrão, Drop D, meio tom e um tom abaixo, DADGAD, abertas em Sol e Mi), **contrabaixo** (4 e 5 cordas, Drop D), **ukulele**, **cavaquinho** e **violino**, com calibração do Lá (A4).
- **Som de referência real** de cada corda: **violão**, **guitarra** ou **diapasão**, gerados no próprio app com afinação exata.
- **Números das casas** em todos os diagramas de acordes (também no modo canhoto) e pestana mostrada só quando ela existe de verdade.

## [2.5.3] - 2026-12-14

### Editor de Filmes
- **Selecionar vários itens**: `Ctrl` ou `Shift` + clique em clipes, áudios e elementos; **arraste uma caixa** numa área vazia da linha do tempo ou da prévia para selecionar tudo o que ela tocar; `Ctrl+A` seleciona tudo.
- **Apagar vários de uma vez** (`Delete` ou botão), com Desfazer; mover juntos na prévia, duplicar e alinhar o início na agulha.
- **Painéis com alça**: a barra no topo da Biblioteca e dos Ajustes agora arrasta o painel para o outro lado da tela (ou troca com duplo clique), além de botões para trocar, abrir o layout e esconder.

## [2.5.2] - 2026-12-14

### Editor de Filmes
- **Mouse e cliques** em Elementos: seta clara ou escura, mãozinha e toque de celular, **com ou sem efeito de clique** (ondas, círculo, clique duplo, clique direito, toque), destaque em volta do cursor, **mover e clicar** já animado, cliques em qualquer momento (**Clicar aqui**) e **som de clique** sincronizado.
- **Novas molduras**: **Ao vivo** (selo pulsando e espectadores), **Gravando** (borda piscando, tempo e bateria), **Urgente/plantão** com manchete e texto correndo, **Câmera de segurança**, **Chamada de vídeo**, **Story** e **Binóculo**, com textos editáveis.
- **Grossura das bordas** ajustável nas formas (retângulo, elipse, seta, linha, estrela) e **pincel do desenho** com cor, grossura e marca-texto antes de desenhar; bordas e traços mais grossos por padrão.
- **Barra de progresso** que acompanha o filme inteiro (0% no início, 100% no fim, ajustando sozinha quando o filme muda), com **grossura e largura** ajustáveis, posição (topo, base, centro), pontas arredondadas, cor de fundo e porcentagem na tela.

## [2.5.1] - 2026-12-14

### Biblioteca
- Melhorias de estabilidade e organização de pastas de download.

## [2.5.0] - 2026-12-14

### Editor de Filmes
- **Painéis redimensionáveis e móveis** (a posição fica salva), ferramentas com atalhos (`V` `H` `C` `P` `T`), **alças para redimensionar e girar** direto na prévia com quadros-chave e corte de trilhas de áudio.
- **Som inteligente**: forma de onda, música que abaixa só quando há fala, **remover silêncios**, sincronia automática de áudio e vídeo e **cortes no ritmo** da música.
- **Edição automática** com os melhores momentos e **reenquadramento** seguindo o assunto para 9:16, 1:1 ou 4:5.
- **Filme mágico** com duração escolhida, música automática e **10 temas novos**.

### Estúdio de Áudio
- **Agulha arrastável com som** na velocidade do arraste, transporte completo e **ajustes de cada efeito com prévia**.

### Cifras e acordes
- **Cifra detectada a partir do áudio**: quando não há cifra online, o app reconhece os acordes e o tom da música e monta a cifra **alinhada com a letra**, já com o dicionário de acordes.
- **Diagramas sempre montados** para qualquer acorde (com sétimas, nonas, baixo invertido etc.), com **até 12 variações** por acorde e opção **canhoto**.
- **Escolha a variação** de cada acorde e salve **nesta cifra**.
- **Novo editor de cifra** em janela própria, com texto e prévia lado a lado, transposição e salvar com `Ctrl+S`.
- **Imprimir e exportar em PDF** com dicionário de acordes: papel A4 (retrato ou paisagem), A5, A3, Carta, Ofício e Tabloide, margens, fonte, colunas, tamanho dos diagramas e **caber numa folha**.

### Músicas
- Botão **Editor de tags** nos álbuns, artistas, gêneros, anos e playlists, e barra de ações que se adapta a telas menores.
- **Diagnóstico de metadados**: marque itens como **Concluído** e **limpe a lista**.

### Conversor de mídia inteligente
- Reconhece o que foi selecionado e sugere o melhor destino: **vídeo para outro vídeo** (MP4, HEVC, WebM, AV1, MKV, MOV, ProRes, AVI, WMV, OGV, 3GP, troca rápida de contêiner), **só o áudio**, **GIF/WebP/APNG animado** ou **quadro em imagem**.
- **Predefinições por destino**: WhatsApp, Reels/Stories, YouTube, web, TV, e-mail, arquivo e edição, com qualidade, resolução, fps, velocidade, sem áudio e normalização.
- Áudio também em **AAC, AIFF, AC3, WMA e AMR**; vídeo para MP3 corrigido.
- Escolha de **pasta de saída** e nomes que nunca sobrescrevem arquivos.

### Sistema
- **Abrir arquivos com o GCP-Fluid**: torne o app o padrão para fotos, RAW, vídeos e músicas no Windows, macOS e Linux, com guia passo a passo.
- **Guia ilustrado de instalação** ([docs/INSTALACAO.md](docs/INSTALACAO.md)) explicando os avisos do Windows, macOS, Android e Linux: o app é gratuito e de código aberto, e o aviso aparece só porque não pagamos certificados às empresas.

## [2.4.0] - 2026-12-14

### Editor de Filmes ampliado
- **45 transições** em grupos (básicas, movimento, formas, 3D, luz, estilizadas…) com **prévia animada** de cada uma e botão **Variar transições**.
- **Elementos animados**: emojis, ícones, botões de redes sociais (curtir, seguir, inscrever-se, sininho), formas, setas, balões, **desfoque e pixelização** para censurar, molduras e teclas de atalho na tela.
- **Quadros-chave automáticos**: arraste, gire ou redimensione o elemento direto na prévia e o movimento é gravado sozinho; animações de entrada, saída e repetição.
- **Desenho livre** na tela, **captura de atalhos de teclado** para tutoriais e **marcadores com nome e cor** na régua (`M`).
- **Modelos por finalidade**: notícias, esportes, educação, redes sociais, documentário, cinema, terror, desenho animado e outros, com textos, molduras e trilha.
- **Textos prontos** animados com prévia e muitos estilos novos.
- **Banco de sons**: 24 efeitos sonoros e 16 trilhas por estilo criados no próprio aparelho, sem download.
- **Mais vídeos da biblioteca na mesma linha do tempo**, com busca na pasta atual ou em toda a biblioteca.
- **Girar, espelhar, zoom e enquadramento** por clipe e movimento de câmera também em vídeos.
- **Editar** um vídeo agora abre direto a linha do tempo (o editor rápido continua a um toque).
- Botões de **Desfazer/Refazer** sempre à vista e avisos com **Desfazer** ao apagar.

### Estúdio de Áudio
- **Cortar trechos como num editor de vídeo**: `S` divide (`Ctrl+B` / `⌘B`), apague vários trechos e junte com **ímã**; regiões, marcadores e fades.
- **Plugins externos (VST, AU, LV2…)** no computador: envie a seleção ou o áudio inteiro ao seu programa de áudio favorito; ao salvar lá, o resultado volta sozinho para o editor (com Desfazer).
- **Karaokê mais forte** com o novo modo **Máxima** para remover a voz.

### Músicas
- **Busca de álbuns ampliada** em várias fontes de catálogo musical (inclusive lojas e bases colaborativas), com capas, nomes, anos e faixas.
- Botões de modo de exibição da biblioteca de músicas voltaram a funcionar.
- Player de música **recolhível ou ocultável** durante a edição de vídeo.
- **Limpar a fila** de vídeos baixados (com Desfazer).

### Android
- Vídeos voltam a tocar (leitura por trechos e tipo de arquivo correto) e **miniaturas nativas** de vídeos e fotos (inclusive HEIC).
- **Importação de pastas com subpastas** e arquivos sem extensão; prévia da primeira foto de cada pasta.
- **Aplicar dados do álbum** agora grava as tags nos arquivos MP3 e FLAC e baixa as capas.
- Linha do tempo de vídeo pensada para **modo retrato e toque**.
- Corrigido: ao reabrir o app depois de fechado, a tela podia ficar escura e parecer travada enquanto lia a biblioteca.

## [2.3.0] - 2026-12-13

### Novo: Editor de Filmes
- **Filmes com vários vídeos e fotos** numa linha do tempo magnética: aparar pelas bordas, dividir na agulha (`S`), reordenar arrastando, duplicar, velocidade de `0.25×` a `4×`, volume e mudo por clipe.
- **11 transições** (dissolver, fade preto, flash branco, deslizar, empurrar, zoom, cortina, círculo, desfoque, giro e corte seco) com duração ajustável e prévia animada.
- **8 estilos de título animado** (Clássico, Impacto, Cinema, Legenda de nome, Neon, Máquina de escrever, Minimalista e Créditos rolando), cartelas de título com fundos em degradê e texto sobre qualquer clipe.
- **Temas de um toque** (Simples, Cinema, Memórias, Viagem, Festa, Clássico P&B e Minimal) que mudam visual, transições, títulos, fonte, faixas de cinema, vinheta e granulação.
- **Ken Burns** automático nas fotos e **fundo desfocado** para vídeos verticais em filmes deitados (e vice-versa).
- **Trilha sonora e narração**: músicas da biblioteca com entrada/saída suave e **abaixamento automático** sob a fala; grave a narração direto na agulha; separe o som de um vídeo.
- **Formatos** 16:9, 9:16 (Reels, Stories, Status), 1:1, 4:5 e 21:9.
- **Filme mágico**: escolha fotos e vídeos e o app monta o filme em ordem cronológica, com abertura, encerramento, tema e música.
- **Exportação** com imagem e som em 480p a 1440p, 24/30/60 fps; no computador o filme sai em **MP4 H.264** que abre em qualquer celular, TV e no WhatsApp. Também salva qualquer quadro como foto.
- Menu de contexto (botão direito e toque longo), atalhos de teclado e layout próprio para celular.

### Novo: Estúdio de Áudio
- **Gravador de voz e notas** com escolha de microfone ou interface de áudio/placa de som, modo voz ou estúdio, contagem regressiva, ganho, retorno, medidores L/R com indicador de saturação, contador grande, marcadores e salvamento automático.
- **Editor de áudio** com forma de onda, seleção, zoom, cortar/copiar/colar, silêncio, desfazer/refazer e **efeitos base**: normalizar, redução de ruído, porta de ruído, realce de voz, compressor, limitador, equalização, graves, eco, reverb, telefone, fades, inverter e remover pausas.
- **Áudios do WhatsApp**: abra, ouça, converta e **transcreva** (texto, legendas `.srt` e resumo com IA).
- **Conversor de áudio aprimorado** em lote: MP3, M4A, ALAC, FLAC, WAV, Opus e OGG, com normalização, limpeza de ruído, mono, taxa de amostragem e preservação de capa e tags.

### Músicas e Player audiófilo
- Reprodução **sem intervalo entre faixas** (álbuns contínuos), modo **Hi-Fi** na taxa original do arquivo, ReplayGain, equalizador de 10 bandas, escolha da saída de áudio e karaokê em tempo real mais preciso.
- **Músicas & Player** completo: faixas, álbuns, artistas, gêneros, anos, pastas e playlists, com filtros, ordenação, estrelas, bandeiras, seleção em lote, fila e ações rápidas.
- **Editor de tags em lote** gravando nos arquivos, busca segura de álbum na internet com conferência faixa a faixa, **renomeador** de arquivos e **diagnóstico de metadados**.
- **Importação de pen drive e HD externo** e cifras encontradas na busca agora importam corretamente.

### Assistente para todas as mídias
- O assistente agora atua na galeria, em músicas, pessoas, vídeos e ferramentas, sempre **focado na seleção** (ou no que está na tela): busca, seleciona, filtra, classifica, toca e organiza músicas, corrige tags, converte, transcreve, monta filmes e abre qualquer ferramenta.
- Sugestões rápidas que mudam conforme o contexto.

### Pessoas e tags
- Marcações de rosto no lugar certo e o **"Quem é?"** com os rostos sem nome listados abaixo da barra de detecção.
- Nomes e tags **sugerem o que já existe** enquanto você digita, sem duplicar por acento ou maiúsculas.
- **Gerenciar tags**: renomear, juntar grafias diferentes e remover em todas as pessoas.

### Interface
- **Filtro rápido por tipo de mídia** em Todas as mídias.
- **Ações rápidas** com botão direito e toque longo em toda a galeria.
- **Copiar e colar** e **compartilhar no WhatsApp** a partir dos menus.
- **Botão e gesto de voltar** no celular fecham telas e voltam um passo por vez.
- Avisos e diálogos sempre na frente; elementos que estouravam a tela foram corrigidos.

## [2.2.3] - 2026-12-13

### Corrigido (Editor de Vídeo e Progresso)
- **Trava pós-exportação de vídeo corrigida**: corrigida a chamada `busy().done()` ao encerrar a exportação (e também no Karaokê HD e YT Studio), com botão **Cancelar (Esc)** funcional e timeout seguro para que a janela de progresso nunca fique presa na tela.
- **Textos livres em qualquer canto do Preview**: agora você pode **arrastar o texto diretamente sobre o Preview do vídeo** (mouse ou toque) para posicioná-lo em qualquer lugar da tela, mantendo exatamente a mesma posição na exportação.
- **Cores dos textos corrigidas**: paleta de 8 cores rápidas clicáveis + seletor de cor livre (`input` + `change`) aplicados imediatamente tanto na prévia ao vivo quanto no vídeo exportado.

## [2.2.2] - 2026-12-13

### Corrigido
- **Importação recursiva de pasta raiz de músicas e subpastas**: o leitor de pastas agora segue **links simbólicos (symlinks)** de diretórios/arquivos com proteção contra loops, percorre até 16 níveis de subpastas (até 100.000 arquivos), suporta ainda mais extensões de áudio (`.m4b`, `.oga`, `.mp2`, `.ape`, `.wv`, `.mpc`, `.caf`, `.ac3`, `.mka`, `.spx`), força varredura recursiva ao reimportar pastas, restaura itens previamente ocultados, limpa filtros temporais e abre diretamente em **Músicas & Player** mostrando a contagem correta de arquivos de mídia importados.

## [2.2.1] - 2026-12-13

### Melhorias de UI/UX na Barra Lateral
- **Navegação da Biblioteca muito mais ampla e fluida**: os utilitários (**Separar**, **Conversor**, **Colagem/HQ** e **QR Code**) agora ficam em um **dock horizontal compacto de 4 botões** logo abaixo de **Abrir Arquivo + Importar pasta**, e os atalhos de rodapé (**IA**, **Temas**, **Configurações**, **Atalhos**, **Apoie** e **Sobre**) foram consolidados em uma barra limpa de ícones — liberando mais de 340 px de altura para navegar com folga por Biblioteca, Coleções, Tipos de Mídia, Catálogos e Pastas.

## [2.2.0] - 2026-12-13

### Separação de voz
- **Estúdio Rebalance (Separação Vocal e Mixer ao Vivo)**: separe **Voz** e **Instrumental** localmente (100% offline via STFT espectral) ou em **4 Stems** (Voz, Bateria, Baixo, Outros) quando a separação por IA local estiver disponível; ajuste os volumes independentes de **Voz** e **Instrumental** no mixer ao vivo com presets (*Karaokê*, *Acapella*, *Destacar Voz*, *Original*) e salve a mixagem rebalanceada em `.wav`.

## [2.1.0] - 2026-12-13

### Editor de Vídeo Premium
- **Reprodução contínua após cortes corrigida**: ao cortar o vídeo e tocar a timeline completa, a reprodução agora flui continuamente por todos os clipes sem parar no final do trecho cortado.
- **Régua de tempo e timecode na agulha**: régua graduada no topo da timeline e etiqueta ao vivo com o tempo exato na ponta da agulha vermelha.
- **Transições de Entrada e Saída + Fade rápido pelas bordas**: controles independentes de transição de entrada e saída por clipe, além de alças visuais nos cantos superiores de cada clipe para aplicar **Fade-in** e **Fade-out** arrastando com o mouse ou dedo.
- **Aumentar e diminuir tamanho dos vídeos pelas bordas**: alças de redimensionamento (*trim*) nas bordas esquerda e direita de cada clipe e de cada texto.
- **Canal separado de Textos Sobrepostos + prévia ao vivo das animações**: trilha dedicada **`T · Textos`** acima da trilha de vídeo, com controle de tamanho da fonte, duração arrastável na timeline e todas as 7 animações funcionando ao vivo na prévia.
- **Banco visual de Cor e Filtros**: todos os 12 filtros agora exibem cartões com a **prévia real** do vídeo antes de aplicar.
- **Menu rápido (botão direito e toque longo multitouch)**: acesso imediato a cortar na agulha, velocidade por trecho (`0.5×` / `1×` / `1.5×` / `2×`), Fade-in/Fade-out 1s, silenciar trecho, duplicar e excluir.

### Central de Músicas, Karaokê HD, Buscas Inteligentes e Metadados
- **Biblioteca organizada em Pastas, Artistas, Álbuns, Faixas e Playlists**: navegue pelas pastas exatas onde as músicas foram importadas, por artista, álbum ou lista, e atualize capas e metadados em lote automaticamente.
- **Janelas de edição de metadados, busca e acordes sempre na frente**: corrigido o empilhamento de camadas (`z-index`) para que nenhum diálogo abra atrás do player expandido.
- **Correspondência rigorosa de capas e metadados**: inferência automática de artista/álbum pelas pastas pai e validação por título, artista e duração — evitando puxar capas ou dados de artistas incorretos.
- **Busca inteligente de Cifras e Letras 100% dentro do player**: pesquise cifras e tablaturas na internet aberta e letras sincronizadas diretamente no aplicativo, visualize os resultados e importe com um clique (sem abrir sites externos).
- **Motor Karaokê HD (Local + suporte IA)**: novo pré-processamento espectral local (**STFT com compensação de pan e máscara Wiener**) que remove a voz preservando graves, agudos e imagem estéreo dos instrumentos — com troca instantânea sincronizada, exportação em `.wav` e integração opcional com separação neural local.

### Identidade Unificada: GCP-Fluid Mídia
- Nome atualizado para **GCP-Fluid Mídia** em todos os locais internos, atalhos do sistema (`.desktop`), instaladores, diálogos, Sobre e Configurações.

## [2.0.0] - 2026-12-13

### Nova Identidade: GCP-Fluid Mídia
- O **GCP-Fluid Photo** evoluiu para **GCP-Fluid Mídia**, reunindo **Fotos, Vídeos e Músicas** em uma única central premium para Linux, Windows, macOS (Apple Silicon & Intel) e Android.
- **Migração transparente**: quem já tem o GCP-Fluid Photo instalado recebe a atualização diretamente por cima sem precisar desinstalar e sem perder configurações, catálogos, pessoas ou chaves.
- Botão principal atualizado para **Abrir Arquivo** (suportando fotos, RAW, vídeos e músicas).

### Central de Músicas, Player Premium, Karaokê e Cifras
- **Suporte a todos os formatos de música** (`.mp3`, `.flac`, `.wav`, `.ogg`, `.opus`, `.m4a`, `.aac`, `.wma`, `.aiff`, `.alac`, `.amr`), com permissão `READ_MEDIA_AUDIO` no Android e streaming suave.
- **Player de Música Premium**: mini-player persistente no rodapé enquanto você navega por fotos/vídeos + tela expandida com fundo borrado dinâmico da capa, visualizador de espectro em tempo real, **equalizador de 5 bandas** (7 presets) e fila de reprodução.
- **Modo Karaokê em tempo real**: remove a voz principal instantaneamente via processamento estéreo Mid/Side preservando os graves e instrumentos, com controle de intensidade (0–100%).
- **Letras sincronizadas + Tradução ao vivo**: busca letras sincronizadas, destaca cada verso no tempo exato (com modo **Sincronizada** ou **Tela inteira** e clique para pular) e traduz a letra em paralelo exibindo original + tradução enquanto toca.
- **Cifras e Tablaturas interativas**: pesquise cifras na internet, importe `.txt`/`.pro` ou cole a cifra; detecta automaticamente os acordes e exibe o **dicionário interativo de acordes em SVG** (braço de violão/guitarra), com **transposição de tom (± semitons)** e **rolagem automática** com ajuste de velocidade.
- **Capas online, Metadados e Playlists**: leitura de tags ID3v2/FLAC, edição de metadados (título, artista, álbum, ano, gênero, faixa), download automático de capas em alta resolução e criação de **Playlists (Listas)**.

### Editor de Vídeo com Linha do Tempo
- **Linha do tempo visual multi-clipe** com **agulha vermelha arrastável**, **cortar na agulha (`S`)**, **excluir trechos visualmente (`Delete`)** com fechamento automático (*Ripple*), **duplicar clipe (`Ctrl+D`)** e **Desfazer/Refazer (`Ctrl+Z` / `Ctrl+Shift+Z`)**.
- **Banco de Efeitos Visuais**: **6 transições** entre cortes (`Dissolver`, `Preto`, `Deslizar`, `Zoom`, `Flash`), **12 filtros de cor** (`Cinema`, `Teal & Orange`, `Quente`, `Frio`, `Vívido`, `P&B`, `Sépia`, `Retrô`, `Sonho`, `Dramático`, `Neon`), sliders editáveis de brilho/contraste/saturação/desfoque, rotação/espelhamento e **7 estilos de textos animados** (`Surgimento`, `Subir suave`, `Zoom impacto`, `Máquina de escrever`, `Cartão Cinema`, `Legenda inferior`, `Letreiro Neon`).
- Exportação da linha do tempo completa em `.mp4`/`.webm` + **Capturar quadro** direto para o editor de fotos.

### Biblioteca Inteligente, Conversor e Organizador de Pastas
- **Mapeamento automático de mídias (opcional) + sincronização em tempo real**: mapeia automaticamente Imagens, Vídeos, Músicas e Downloads e observa alterações nas pastas para atualizar os arquivos no app automaticamente.
- **Retirar da biblioteca sem apagar o arquivo físico**: agora o menu oferece claramente **Retirar da biblioteca (manter arquivo)** (com Desfazer) e **Mover para a lixeira (apagar arquivo)**.
- **Conversor de Mídia**: converte imagens em lote (`WebP`, `JPEG`, `PNG`, `BMP`, `GIF`) e áudios/vídeos (`WAV PCM 16-bit`, `WebM/Opus`, `OGG/Opus`, incluindo extração de áudio de vídeos) preservando os originais.
- **Organizador de Pastas**: organiza músicas e mídias automaticamente em subpastas por **Artista / Álbum**, **Ano / Mês** ou **Tipo de mídia** (modo copiar seguro ou mover), com prévia antes de aplicar.

## [1.7.0] - 2026-12-13

### Corrigido (macOS Apple Silicon e Intel)
- **Instalador macOS corrigido (chips M1/M2/M3/M4 e Intel)**: o pacote `.app` agora recebe assinatura ad-hoc limpa e verificada antes de gerar o `.dmg`, eliminando o erro de aplicativo danificado/corrompido ao instalar no Apple Silicon.
- **Permissões fáceis e rápidas no macOS**: declaração completa de todas as permissões de sistema (Fotos, Mesa, Documentos, Downloads, Volumes removíveis e de rede, Câmera, Microfone e Localização) e assistente integrado que verifica o acesso às pastas e abre diretamente os painéis exatos nos Ajustes do Sistema (Arquivos e Pastas, Acesso Total ao Disco e Fotos).
- **Atualização direta no macOS sem desinstalar**: o atualizador agora baixa o `.dmg`, confere o SHA-256, monta em segundo plano, atualiza o `.app` no lugar removendo quarentena e reinicia o aplicativo automaticamente (com fallback seguro caso falte permissão de escrita).
- **Menu nativo e “Abrir com” no macOS**: suporte a `open-file` no Finder e atalhos padrão do macOS (`Cmd+C`, `Cmd+V`, `Cmd+Q`, etc.).

### Novidades
- **Vídeos em vários formatos (Desktop e Android)**: abre, lista com miniaturas e duração e reproduz vídeos (`.mp4`, `.m4v`, `.mov`, `.webm`, `.mkv`, `.avi`, `.ogv`, `.3gp`, `.wmv`, `.flv`, `.mts`, `.ts`) com streaming local suave (suporte a HTTP Range no Desktop e no Android) e permissão `READ_MEDIA_VIDEO` no Android.
- **Editor Rápido de Vídeo**: ao clicar em **Editar** num vídeo, abre um editor rápido dedicado com linha do tempo e recorte **In/Out** (`I`/`O`), avanço quadro a quadro (`,`/`.`), velocidade (`0.25×` a `2×`), volume e mudo, 8 filtros de cor, brilho/contraste/saturação, rotação/espelhamento, texto/marca d’água, **Capturar quadro** direto para o editor de fotos e **Exportar vídeo** editado.
- **Coleções temporais e filtros inteligentes (Desktop e Android)**: barra temporal **Anos | Meses | Dias | Todas** com cartões visuais, barra lateral organizada em **Fototeca**, **Salvo Recentemente**, **Mapa**, **Dias**, **Pessoas**, **Tipos de Mídia** (Fotos, Vídeos, RAW, GIFs e Capturas de tela) e **Armazenamento e Limpeza**.
- **Mapa de fotos (GPS EXIF)**: leitura rápida de coordenadas GPS diretamente do EXIF das fotos com agrupamento por local no mapa interativo e filtro por região.
- **Estatísticas, gráficos de tamanho e Otimização-Limpeza**: gráfico de rosca e barras mostrando o uso de espaço em MB/GB por **tipo de mídia**, **catálogo**, **pasta** e **ano** (na biblioteca inteira ou na coleção atual), lista dos **maiores arquivos** e limpeza direta para a lixeira.
- **Detector inteligente de fotos duplicadas**: identifica cópias exatas (**SHA-256**) e fotos visualmente parecidas ou em sequência (análise perceptual **dHash**), mantendo automaticamente a de maior resolução e mostrando quanto espaço será liberado antes de mover as cópias para a lixeira.
- **Pessoas e marcação de rostos com tags**: detecta rostos localmente ou permite clicar diretamente na foto para marcar pessoas com nome e tags (ex.: Família, Amigos, Trabalho), exibe avatares circulares na coleção **Pessoas**, permite renomear, mesclar e buscar na galeria pelo nome ou tag.

### Melhorias na interface e controles
- **Deslizantes com edição numérica precisa**: clique no valor numérico à direita de qualquer deslizante (ex.: `+10`) para digitar o valor exato com `Enter` (e `Esc` para cancelar).
- **Todos os controles expandidos por padrão + Expandir/Retrair tudo**: todas as seções do painel de Revelação e opções de recorte agora abrem expandidas, com botões **Expandir tudo** e **Retrair tudo** no topo.
- **Correção de Lentes 100% fluida**: os controles manuais e de perfil de lente agora usam a prévia leve durante o arraste (`app.sliding`) e renderizam em resolução cheia ao soltar, eliminando travamentos.
- **Proteção de toque no Android / mobile**: rolar os painéis verticalmente com o dedo não altera mais os deslizantes acidentalmente; o deslize só ativa em arraste claramente horizontal (ou clicando no valor para digitar).

## [1.6.0] - 2026-12-12

### Novidades
- **Detecção prévia de elementos (Remover)**: agora é o primeiro passo do painel. **Mapear (no aparelho)** divide a foto em elementos sem precisar de IA nem de internet; **Detectar com IA** encontra objetos pelo nome. Cada elemento aparece pintado sobre a foto: toque nos que quer tirar (ou marque na lista) e **crie a máscara** para conferir e ajustar antes de aplicar.
- **Intensidade da remoção**: de 10% a 100% (abaixo de 100%, o original continua aparecendo um pouco) e **suavidade da borda**, valendo para remover e preencher, deixar transparente e manter só a seleção.
- **Varinha mágica precisa**: compara as cores como o olho vê (Lab), usa a média de 3×3 ou 5×5 pixels para o ruído da foto não atrapalhar, **para nos contornos fortes**, tem **borda suave** ajustável e preenche pontinhos de brilho. Mexer na tolerância **refaz o último clique na hora**, mostrando a seleção crescer ou encolher antes de aplicar. Alt + clique tira da seleção.
- **7 efeitos novos de HQ**: animação, lápis, HQ antiga, risografia, aquarela, gravura e neon, somando 13 efeitos, todos com miniatura no painel HQ.
- **Controles dos efeitos de HQ**: **intensidade do efeito**, **traço** (mais ou menos contornos e mais grossos) e **retícula e textura**.

### Melhorias
- **Objetos detectados pela IA mais precisos**: sem um modelo de contorno, a caixa da IA vira o contorno real do objeto, calculado pelas cores da foto (antes valia a caixa inteira). Com contorno pela nuvem, se ela falhar num objeto, o cálculo local entra no lugar.
- Com uma ferramenta de máscara ativa, tocar na foto usa a ferramenta; os elementos detectados continuam marcáveis pela etiqueta ou pela lista.
- A porcentagem da área selecionada aparece com o símbolo de %.

## [1.5.0] - 2026-12-12

### Novidades
- **Apresentação nova**: tela própria com barra de **tocar/pausar**, **anterior**, **próxima** e **parar**, contador de fotos, linha de progresso, **tempo por foto** (2 a 30 segundos), **repetir**, **ordem aleatória** e **tela cheia**. Os controles **somem sozinhos** e voltam com um toque na tela ou ao mexer o mouse, para não atrapalhar a foto; pausada no celular, a tela também fica limpa, com um selo discreto de pausa.
- **11 transições de slide**: esmaecer, deslizar, empurrar, zoom, panorâmica suave, dissolver com desfoque, virar, cortina, círculo, cubo e sem transição, além de **aleatória**.
- **Apresentação no celular**: tocar no meio mostra ou esconde os controles, tocar nas bordas ou deslizar para os lados troca a foto, deslizar para baixo ou o botão voltar do Android sai. No computador: Espaço pausa, ← → trocam, + e − mudam o tempo, T troca a transição, F tela cheia e Esc sai.
- Apresentação também das **fotos selecionadas** na galeria e de um **catálogo** inteiro.
- **Catálogos com ícone e cor**: escolha entre 36 ícones e 12 cores (ou qualquer outra cor), com prévia, para separar os catálogos de relance na barra lateral.
- **Organizar em catálogos**: coloque as fotos selecionadas em **vários catálogos de uma vez** (o traço indica onde só algumas já estão) e **mova** fotos de um catálogo para outro, com **Desfazer**.
- **Importar direto num catálogo**: fotos soltas ou uma pasta inteira entram já dentro do catálogo escolhido.
- **Gerenciar catálogos**: editar, subir e descer na lista, duplicar e apagar em um só lugar.
- **Excluir fotos em lote**: selecione fotos na galeria e mova todas para a lixeira de uma vez, com uma única confirmação (no Android, uma única confirmação do sistema). A tecla Delete também vale para a seleção.
- **Novo ícone de IA**, mais moderno, nas funções de inteligência artificial, e ícones sem estrelinhas no app e na página do projeto.

### Corrigido
- **QR Code no Android**: a janela não fica mais cortada para o lado; prévia em cima e opções embaixo, na largura da tela.
- **Filtros no celular**: as miniaturas aparecem inteiras, com o nome sobre a imagem, em fileiras que correm de lado, e os botões do filtro ocupam uma linha só.
- **Rolar sem mudar controles**: ao rolar os painéis com o dedo, os controles deslizantes não mudam mais de valor; eles só respondem ao arrastar para os lados.

## [1.4.1] - 2026-12-12

### Corrigido
- **Animação no WhatsApp**: a animação agora chega animada. **Enviar no WhatsApp** manda um **GIF animado** (ou um **vídeo MP4**, se você escolher), nunca uma imagem parada. A figurinha animada enviada pelo botão **Enviar pelo WhatsApp** também vai como GIF; para instalar como figurinha de verdade, use **Adicionar ao WhatsApp** no celular.
- GIFs enviados ao WhatsApp ganham fundo branco, para a transparência não virar preto.

### Novidades
- **Ver GIFs animados**: GIF, WebP animado e APNG tocam no visualizador e no editor, com uma barra para pausar, ver quadros e duração e exportar.
- **Editar GIFs animados**: ajustes, filtros, Revelação, retoques, remoção, girar, espelhar, recortar e redimensionar valem para todos os quadros, e textos e formas (animados ou não) entram por cima. Salvar em GIF ou WebP mantém a animação.
- **Exportar como vídeo**: a animação (do GIF, das camadas ou das duas juntas) sai em **vídeo MP4** (H.264), com duração de 1 ciclo, 5, 10 ou 15 segundos, pronto para WhatsApp e redes sociais.
- **GIF** entrou na lista de formatos de exportação.

## [1.4.0] - 2026-12-12

### Novidades
- **Animação de textos e formas**: cada texto, seta, forma, numeração ou adesivo pode ganhar uma animação própria (pulsar, coração, quicar, balançar, pêndulo, tremer, girar, flutuar, gelatina, piscar, esmaecer, surgir, aproximar, deslizar, subir, máquina de escrever, desenhar, arco-íris e neon), com velocidade e atraso. Todas as camadas animadas tocam juntas, em loop, por cima da foto, e dá para ver a animação no próprio editor.
- **Exportar animação**: salve como **GIF animado** (para o computador e redes sociais), **WebP animado** ou **figurinha animada** do WhatsApp, escolhendo tamanho e quadros por segundo, com prévia ao vivo. Também dá para compartilhar ou enviar direto no WhatsApp, e o GIF continua animado.
- **Figurinhas direto no WhatsApp (Android)**: o botão **Adicionar ao WhatsApp** instala o pacote como figurinhas de verdade (estáticas ou animadas), sem passar por imagem. Com uma figurinha só, o app completa o pacote mínimo com variações. A figurinha de uma foto com camadas animadas já abre como **Camadas animadas**.
- **Formas premium**: setas **afiladas** e em **bloco**, além da seta de linha, com **contorno** de outra cor, **brilho** e sombra; retângulos e elipses com contorno e brilho; **estilos rápidos** com prévia (cores, preenchidas, marca-texto e com brilho) que valem para a forma selecionada ou para a próxima.
- **Formas como camadas de verdade**: com a ferramenta de forma ativa, um clique numa forma já existente seleciona e permite mover, redimensionar e mudar cor, espessura e estilo, sem precisar desfazer e desenhar de novo.
- **Perfis de câmera e lente**: busca rápida por nome (ex.: "sony 24-70") e **Atualizar pela internet**, que baixa do banco público de perfis só as câmeras e lentes novas, sem sair do app nem importar arquivos.
- **Gestos e toque (Android e telas sensíveis ao toque)**: o menu do toque longo só abre depois de segurar o dedo parado (com um anel mostrando o tempo), então selecionar e usar dois dedos não abre o menu sem querer. Deslizar na barra superior, ou com dois dedos fora da foto, volta e avança entre as telas; os botões voltar e avançar do mouse e **Alt + ← / →** fazem o mesmo.

### Melhorias
- **Remover fundo mais preciso**: o recorte protege o miolo do assunto, fecha furos e tira manchas soltas, e objetos seguros pela pessoa (bolsa, buquê, instrumento) ficam junto com ela.
- **Remover mais simples**: as opções foram reunidas em três grupos (**Recortar**, **Apagar da foto** e **Trocar**) e **Remover o assunto** faz o contrário de remover o fundo em um toque. As opções avançadas do fundo ficam recolhidas.
- **Seleção invertida clara**: a seleção mostra se está **invertida** ou **normal** e quanto da foto ela cobre, e o que fazer com ela aparece em cartões com explicação (apagar e preencher, manter só a seleção, deixar transparente ou copiar para uma camada).
- **Android com visual premium**: janelas viram painéis que sobem de baixo, com alça, cantos arredondados, botões maiores e nada cortado para os lados (figurinha, IA e modelos, enviar pelo WhatsApp, impressão).

### Verificado
- Exportar, imprimir, compartilhar e enviar geram só a imagem (foto e camadas), sem o fundo do editor, a grade ou as marcas de seleção.

## [1.3.2] - 2026-12-12

### Corrigido
- **Correções com IA**: o erro "offset is out of bounds" (código `GFP-APP-4350`) ao afinar o nariz, embelezar ou emagrecer não acontece mais. A IA agora recebe a foto num quadro quadrado e devolve a posição do rosto numa escala fixa; respostas em qualquer outro formato são conferidas e ajustadas para dentro da foto.
- **Assistente honesto**: quando uma edição falha, o Assistente diz que nada mudou (com um aviso em destaque), mesmo que o modelo de IA responda "Pronto!".

### Novidades
- **Camada ativa**: a camada selecionada passa a ser o alvo de tudo. Ajustes, filtros, Revelação, vinheta, correções de retrato, remoção, troca de cor e de céu e o Assistente (que também gira, endireita e recorta a camada) editam só ela, e a IA recebe só a imagem dessa camada (antes lia todas as fotos juntas). As máscaras locais e a correção de lente continuam valendo para a foto.
  - Uma barra **Editando** no topo dos painéis mostra a camada ativa, com miniatura, e troca a camada ali mesmo. O Assistente mostra o mesmo logo abaixo do título.
  - Na foto, a camada ativa ganha um contorno tracejado com o nome; no painel Camadas, o selo **Ativa**. Clique em **Fundo (foto)** para voltar a editar a foto.
  - A camada continua ativa ao trocar de ferramenta, e desfazer e refazer valem para ela.
- **Navegação como nos editores profissionais** (no Mac, com Cmd e Option):
  - **Alt + rolagem** (Option no Mac) amplia e reduz no ponto do cursor; **Ctrl + rolagem** (Cmd no Mac) ou **Shift + rolagem** movem a tela para os lados; a rolagem sozinha sobe e desce, e no touchpad os dois dedos movem para qualquer lado. A pinça do touchpad amplia e reduz.
  - Fora da imagem o cursor vira uma **mão**: clique e arraste para mover a tela.
  - No visualizador, a rolagem continua ampliando.
- **Atalhos personalizáveis**: em **Atalhos** (F1), clique num atalho e pressione a nova combinação para gravá-la ao vivo. Dá para ter mais de um atalho por ação, tirar um atalho, ver os conflitos antes de trocar e **voltar ao padrão** uma ação (↺) ou todas (**Restaurar todos os padrões**). As dicas dos botões e menus mostram os atalhos escolhidos, e no Mac aparecem ⌘ ⌥ ⇧.
- **IA grátis, passo a passo**: a janela **IA e modelos** explica como conseguir uma chave sem pagar (Google Gemini, Groq, OpenRouter, Ollama no próprio computador e o teste do Mistral), com o selo **Grátis** em cada serviço.

### Mudanças
- A aba **Camadas** fica antes de **Ajustes** no editor.
- O tema que acompanha as cores da área de trabalho se chama **Sistema**, e o instalador de dois cliques para Linux passa a ser a **instalação por usuário**.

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
- **Atualizações direto no app**: o app avisa quando há versão nova, baixa, confere o SHA-256 e aplica sozinho (Windows, macOS, .deb, .rpm, Arch, AppImage e instalação por usuário), sem desinstalar.
- **Instaladores para todos os sistemas**: Windows (.exe), macOS Apple Silicon e Intel (.dmg), Debian/Ubuntu (.deb), Fedora/openSUSE (.rpm), Arch/Manjaro (.pacman), AppImage, instalação por usuário (dois cliques) e **Android** (APK assinado, para celulares, tablets e Chromebooks, em retrato e paisagem).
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
