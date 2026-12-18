# Sfondo 3D del hero (sito Stokka)

Il hero della home carica `public/site/hero-warehouse.glb` con `src/components/site/hero-scene.tsx`.
**Se il file non c'è, il livello non appare** e il hero resta pulito: oggi il file non è nel repository perché serve un modello con licenza chiara.

## Come aggiungerlo
1. Scegli un modello di magazzino (scaffali, bancali, carrello, camion) con licenza che permette l'uso commerciale
   (CC0, oppure CC-BY con la scritta di attribuzione in fondo alla pagina, oppure acquistato). Controlla sempre la licenza del singolo file.
2. Esportalo in **GLB**, meglio sotto 3 MB (compressione Meshopt o Draco con `gltf-transform optimize`). Le animazioni nel file (camion, carrello) partono da sole.
3. Salvalo come `public/site/hero-warehouse.glb`. Il componente lo inquadra da solo, aggiunge luce da studio e ombra a terra e lo ruota lentamente.
4. Controlla il testo: il velo bianco a sinistra del hero (in `src/app/(site)/page.tsx`) tiene leggibile il titolo; se il modello è scuro, aumenta il velo.

## Comportamento
- Three.js si carica solo quando il file esiste; si ferma fuori schermo, con scheda in background, con «riduci movimento» e su dispositivi con due core o meno (un solo fotogramma).
- La Content-Security-Policy permette `blob:` in `connect-src` perché il caricatore glTF legge le texture incorporate come blob.
