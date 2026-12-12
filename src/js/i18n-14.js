// Traduções dos recursos da versão 1.4: toque e gestos, formas, animação das
// camadas (GIF e WebP animado), figurinhas no WhatsApp, Remover e lentes.
const ROWS = {
  // Navegação
  sc_nav_back: ['Voltar', 'Back', 'Atrás'],
  sc_nav_forward: ['Avançar', 'Forward', 'Adelante'],
  nav_nothing_forward: ['Nada para avançar.', 'Nothing to go forward to.', 'Nada para avanzar.'],


  // GIF animado e vídeo (1.4.1)
  anim_video: ['Vídeo MP4', 'MP4 video', 'Vídeo MP4'],
  anim_video_len: ['Duração do vídeo', 'Video length', 'Duración del vídeo'],
  anim_one_loop: ['1 ciclo', '1 loop', '1 ciclo'],
  anim_export_hint_gif: ['A animação da imagem e as camadas animadas tocam juntas. Ajustes, filtros e retoques valem para todos os quadros.', 'The image animation and the animated layers play together. Adjustments, filters and retouching apply to every frame.', 'La animación de la imagen y las capas animadas se reproducen juntas. Ajustes, filtros y retoques valen para todos los fotogramas.'],
  wa_gif_note: ['Vai como GIF: no WhatsApp ele chega animado. Para figurinha de verdade, use Adicionar ao WhatsApp no celular.', 'It goes as a GIF, so it arrives animated in WhatsApp. For a real sticker, use Add to WhatsApp on your phone.', 'Va como GIF: en WhatsApp llega animado. Para un sticker de verdad, usa Añadir a WhatsApp en el móvil.'],
  wa_video_note: ['Vai como vídeo MP4, que toca no WhatsApp e em qualquer celular.', 'It goes as an MP4 video, which plays in WhatsApp and on any phone.', 'Va como vídeo MP4, que se reproduce en WhatsApp y en cualquier móvil.'],
  fmt_gif: ['GIF animado quando a imagem ou as camadas são animadas; senão, uma imagem GIF simples (256 cores).', 'Animated GIF when the image or its layers are animated; otherwise a plain GIF image (256 colors).', 'GIF animado cuando la imagen o las capas están animadas; si no, una imagen GIF simple (256 colores).'],
  fmt_gif_short: ['animado, 256 cores', 'animated, 256 colors', 'animado, 256 colores'],

  // Formas
  quick_styles: ['Estilos rápidos', 'Quick styles', 'Estilos rápidos'],
  arrow_style: ['Tipo de seta', 'Arrow type', 'Tipo de flecha'],
  arrow_tapered: ['Afilada', 'Tapered', 'Afilada'],
  arrow_block: ['Bloco', 'Block', 'Bloque'],
  arrow_line: ['Linha', 'Line', 'Línea'],
  shape_edge: ['Contorno', 'Outline', 'Contorno'],
  shape_edge_hint: ['Borda de outra cor em volta da forma, para destacar em qualquer fundo.', 'A border in another color around the shape, so it stands out on any background.', 'Borde de otro color alrededor de la forma, para destacar sobre cualquier fondo.'],
  shape_gloss: ['Brilho', 'Gloss', 'Brillo'],
  shape_gloss_hint: ['Leve degradê de luz por cima, com aspecto acabado.', 'A soft highlight gradient on top for a polished look.', 'Un degradado de luz suave encima, con aspecto pulido.'],
  qs_red: ['Vermelho', 'Red', 'Rojo'], qs_yellow: ['Amarelo', 'Yellow', 'Amarillo'], qs_blue: ['Azul', 'Blue', 'Azul'],
  qs_green: ['Verde', 'Green', 'Verde'], qs_purple: ['Roxo', 'Purple', 'Morado'], qs_black: ['Preto', 'Black', 'Negro'],
  qs_white: ['Branco', 'White', 'Blanco'], qs_orange: ['Laranja', 'Orange', 'Naranja'],
  qs_redfill: ['Vermelho preenchido', 'Red fill', 'Relleno rojo'], qs_yellowfill: ['Marca-texto', 'Highlighter', 'Resaltador'],
  qs_bluegloss: ['Azul com brilho', 'Glossy blue', 'Azul brillante'], qs_plain: ['Simples', 'Plain', 'Simple'],

  // Animação das camadas
  anim_title: ['Animação', 'Animation', 'Animación'],
  anim_none_short: ['Nenhuma', 'None', 'Ninguna'],
  anim_pick_layer: ['Selecione um texto, forma ou adesivo para animar.', 'Select a text, shape or sticker to animate.', 'Selecciona un texto, forma o adhesivo para animar.'],
  anim_delay: ['Atraso', 'Delay', 'Retraso'],
  anim_play: ['Ver animação', 'Play', 'Reproducir'],
  anim_stop: ['Parar', 'Stop', 'Detener'],
  anim_export: ['Exportar animação', 'Export animation', 'Exportar animación'],
  anim_none: ['Nenhuma camada está animada. Escolha uma animação para um texto ou forma.', 'No layer is animated. Pick an animation for a text or shape.', 'Ninguna capa está animada. Elige una animación para un texto o forma.'],
  anim_format: ['Formato', 'Format', 'Formato'],
  anim_webp: ['WebP animado', 'Animated WebP', 'WebP animado'],
  anim_sticker: ['Figurinha', 'Sticker', 'Sticker'],
  anim_size: ['Tamanho (lado maior)', 'Size (long side)', 'Tamaño (lado mayor)'],
  anim_fps: ['Quadros por segundo', 'Frames per second', 'Fotogramas por segundo'],
  anim_export_hint: ['Todas as camadas animadas tocam juntas, em loop, por cima da foto.', 'All animated layers play together, looping, over the photo.', 'Todas las capas animadas se reproducen juntas, en bucle, sobre la foto.'],
  anim_rendering: ['Gerando a animação…', 'Rendering the animation…', 'Generando la animación…'],
  anim_export_title: ['Exportar animação', 'Export animation', 'Exportar animación'],
  anim_export_go: ['Salvar', 'Save', 'Guardar'],
  anim_share: ['Compartilhar', 'Share', 'Compartir'],
  anim_send_wa: ['Enviar no WhatsApp', 'Send on WhatsApp', 'Enviar por WhatsApp'],
  anim_send_gif: ['GIF animado', 'Animated GIF', 'GIF animado'],
  anim_pulse: ['Pulsar', 'Pulse', 'Latir'], anim_heartbeat: ['Coração', 'Heartbeat', 'Latido'], anim_bounce: ['Quicar', 'Bounce', 'Rebotar'],
  anim_wiggle: ['Balançar', 'Wiggle', 'Menear'], anim_swing: ['Pêndulo', 'Swing', 'Péndulo'], anim_shake: ['Tremer', 'Shake', 'Temblar'],
  anim_spin: ['Girar', 'Spin', 'Girar'], anim_float: ['Flutuar', 'Float', 'Flotar'], anim_jelly: ['Gelatina', 'Jelly', 'Gelatina'],
  anim_blink: ['Piscar', 'Blink', 'Parpadear'], anim_fade: ['Esmaecer', 'Fade', 'Desvanecer'], anim_pop: ['Surgir', 'Pop in', 'Aparecer'],
  anim_zoom: ['Aproximar', 'Zoom in', 'Acercar'], anim_slide: ['Deslizar', 'Slide in', 'Deslizar'], anim_rise: ['Subir', 'Rise', 'Subir'],
  anim_typewriter: ['Máquina de escrever', 'Typewriter', 'Máquina de escribir'], anim_draw: ['Desenhar', 'Draw on', 'Dibujar'],
  anim_rainbow: ['Arco-íris', 'Rainbow', 'Arcoíris'], anim_neon: ['Neon', 'Neon', 'Neón'],
  wa_anim_layers: ['Camadas animadas', 'Animated layers', 'Capas animadas'],

  // WhatsApp
  wa_add: ['Adicionar ao WhatsApp', 'Add to WhatsApp', 'Añadir a WhatsApp'],
  wa_add_android_only: ['Adicionar o pacote direto ao WhatsApp só funciona no Android. No computador, salve as figurinhas e envie pelo celular.', 'Adding the pack straight to WhatsApp only works on Android. On the computer, save the stickers and send them from your phone.', 'Añadir el paquete directo a WhatsApp solo funciona en Android. En la computadora, guarda los stickers y envíalos desde el móvil.'],
  wa_added: ['Pacote adicionado ao WhatsApp.', 'Pack added to WhatsApp.', 'Paquete añadido a WhatsApp.'],
  wa_rejected: ['O WhatsApp não aceitou o pacote ({0}).', 'WhatsApp did not accept the pack ({0}).', 'WhatsApp no aceptó el paquete ({0}).'],
  wa_missing: ['WhatsApp não encontrado neste aparelho.', 'WhatsApp is not installed on this device.', 'WhatsApp no está instalado en este dispositivo.'],

  // Remover
  rg_cutout: ['Recortar', 'Cut out', 'Recortar'],
  rg_erase: ['Apagar da foto', 'Erase from photo', 'Borrar de la foto'],
  rg_change: ['Trocar', 'Replace', 'Cambiar'],
  rm_bg_desc2: ['Deixa só o assunto principal, com o fundo transparente.', 'Keeps only the main subject, with a transparent background.', 'Deja solo el sujeto principal, con fondo transparente.'],
  rm_subject: ['Remover o assunto', 'Remove the subject', 'Quitar el sujeto'],
  rm_subject_desc: ['O contrário: some a pessoa ou objeto e fica o fundo.', 'The opposite: the person or object goes and the background stays.', 'Lo contrario: se va la persona u objeto y queda el fondo.'],
  sel_is_inverted: ['Invertida: tudo menos o marcado ({0})', 'Inverted: everything except what you marked ({0})', 'Invertida: todo menos lo marcado ({0})'],
  sel_is_normal: ['Selecionado: o que você marcou ({0})', 'Selected: what you marked ({0})', 'Seleccionado: lo que marcaste ({0})'],
  oc_fill_desc: ['Apaga e preenche com o que está em volta.', 'Erases it and fills with the surroundings.', 'Lo borra y lo rellena con lo de alrededor.'],
  oc_keep_desc: ['Fica só a seleção; o resto vira transparente.', 'Only the selection stays; the rest turns transparent.', 'Solo queda la selección; el resto queda transparente.'],
  oc_clear_desc: ['A seleção vira transparente.', 'The selection turns transparent.', 'La selección queda transparente.'],
  oc_layer_desc: ['Copia a seleção para uma camada nova.', 'Copies the selection to a new layer.', 'Copia la selección a una capa nueva.'],

  // Lentes
  lens_search_ph: ['Buscar câmera ou lente (ex.: sony 24-70)', 'Search camera or lens (e.g. sony 24-70)', 'Buscar cámara u objetivo (ej.: sony 24-70)'],
  lens_search_none: ['Nada encontrado. Tente atualizar pela internet.', 'Nothing found. Try updating from the internet.', 'Nada encontrado. Prueba actualizar por internet.'],
  lens_update_online: ['Atualizar pela internet', 'Update from the internet', 'Actualizar por internet'],
  lens_updating: ['Atualizando…', 'Updating…', 'Actualizando…'],
  lens_update_progress: ['Baixando perfis: {0} de {1}', 'Downloading profiles: {0} of {1}', 'Descargando perfiles: {0} de {1}'],
  lens_update_new: ['Novidades: {0} câmeras e {1} lentes.', 'New: {0} cameras and {1} lenses.', 'Nuevo: {0} cámaras y {1} objetivos.'],
  lens_update_current: ['O banco de perfis já está atualizado.', 'The profile database is already up to date.', 'La base de perfiles ya está actualizada.'],
  lens_update_fail: ['Não deu para atualizar agora ({0}).', 'Could not update right now ({0}).', 'No se pudo actualizar ahora ({0}).'],
  lens_online_date: ['Atualizado pela internet em {0}', 'Updated from the internet on {0}', 'Actualizado por internet el {0}'],
};

const PLURALS = {};

function build(i) {
  const out = {};
  for (const [k, v] of Object.entries({ ...ROWS, ...PLURALS })) out[k] = Array.isArray(v) ? v[i] : { one: v.one[i], other: v.other[i] };
  return out;
}
export const V14 = { pt: build(0), en: build(1), es: build(2) };
