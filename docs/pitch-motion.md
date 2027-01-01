# Pitch: movimento, dati, gallerie e interattivi (dopo la fase 43)

Verifica degli strumenti che rendono dinamica una presentazione e ciò che ne è
seguito. La regola che guida tutto: **ogni movimento dentro una slide è un passo
sulla timeline**. Non esiste un'animazione nascosta in un pannello a parte: chi la
aggiunge, dall'ispettore o dal pulsante **+ Movimento** della timeline, trova una
barra che si trascina, si accorcia, si sposta e si scorre con la testina.

## Il modello

- Un passo cambia lo stato (`patches`); **come** quel cambiamento si muove sta in
  `ComponentPatch.motion` (`PatchMotion`: `enter`, `exit`, `emphasis`, `repeat` 1–12,
  `easing`, `path`). Il movimento non è mai stato: uno stato preso a metà è sempre
  quello dei campi, quindi stampa, PDF, miniatura e passo saltato restano corretti.
- I campi propri di un componente cambiano per passo con `props` (`STEP_FIELDS` in
  `steps.ts`): dati, evidenziazione e titolo di un grafico, valore di una metrica,
  elemento di una galleria, pannello aperto, punto mostrato, zoom e fuoco di
  un'immagine. `fieldSource` dice quale passo ha scritto il valore che si vede, e
  l'ispettore modifica lì invece che nella base.
- Il player (`runtime/motion.ts`, `player.ts`) e lo scrub dell'editor (`scrub.ts`)
  leggono gli stessi fotogrammi: ciò che si vede trascinando la testina è ciò che vede
  il pubblico.

## Cosa c'è adesso

| Area | Prima | Adesso |
| --- | --- | --- |
| Entrate e uscite | Cinque entrate (dissolvenza, dal basso, da sinistra, da destra, scala), una per passo e uguale per tutti i componenti che il passo mostra; l'uscita era una dissolvenza. | 16 effetti più «nessuno» (`ENTRANCES`), per entrata **e** uscita, per componente, sulla curva del passo o su una propria. Rispettano la rotazione del componente invece di sovrascriverla. |
| Enfasi | Nessuna. | 11 enfasi (`EMPHASES`: pulsazione, battito, scossa, oscillazione, rimbalzo, altalena, giro, gelatina, galleggia, lampeggio, bagliore), ripetibili fino a 12 volte, composte in modo additivo sopra lo spostamento del passo. |
| Percorsi | Lo spostamento andava in linea retta. | Arco sopra o sotto (`path`), anche concatenato su più passi. |
| Curve | Cinque curve CSS. | Più «indietro», «molla», «rimbalzo», «elastico» (`runtime/ease.ts`), come `linear()` CSS e come funzione JS per i tween dal vivo. |
| Transizioni di scena | Quattro (dissolvenza, spinta, scala, dissolvenza sfocata). | Dieci (`SCENE_TRANSITIONS`, `runtime/transitions.ts`), con una clip sulla timeline la cui fine accorcia o allunga la durata (0–3 s). |
| Timeline | Le barre dicevano solo «cambiato». | Ogni barra porta il nome del suo effetto («Pop, Battito ×3», «spostato · Arco sopra»). **+ Movimento** aggiunge un'entrata, un'enfasi o un'uscita alla selezione, dove sta la testina; in ispettore la sezione **Movimento · passo N** modifica effetto, ripetizioni, curva, percorso, inizio, durata e i campi che il passo cambia, o toglie il componente dal passo. |
| Dati | Barre e linee. | Nove tipi (`CHART_KINDS`: anche barre orizzontali, impilate, area, ciambella, radar, waffle), crescita all'entrata, morph dei valori tra passi, evidenziazione e titolo per passo. Metriche che contano (rispettando prefisso, suffisso e separatori: «€80» → «€175»), con anello, contatore o barra. Ogni tipo esporta come grafico nativo modificabile in PowerPoint. |
| Gallerie | Griglia, carosello, confronto. | Anche **pila** di carte, e cornici **dispositivo** (telefono, tablet, portatile, browser, monitor; chiara o scura) per immagini, video, gallerie e componenti personalizzati. |
| Interattivi | Controlli a pulsanti segmentati; pannelli a schede e a fisarmonica. | Stili **slider**, **interruttore** (solo con due opzioni), **schede** e **quiz** (risposta giusta, testi di esito); pannelli **flip card** (fronte e retro); punti di interesse con l'anello che pulsa. |
| Inserisci | — | 21 voci nuove nelle famiglie Gallerie, Dati, Interattivi e Movimento (`catalogMore.ts`), ognuna già animata con passi veri: mockup, gara di barre, contatori, anello, indicatore, quiz, flip card, slider e interruttore legati a una metrica, lista a cascata, enfasi, Ken Burns, percorso ad arco. |

## Difetti trovati verificando

- **Un movimento aggiunto all'ingresso non partiva presentando.** Il passo che
  `+ Movimento` crea a step 0 parte «dopo il precedente»; il player giocava la catena
  di apertura solo entrando in avanti, e il presentatore avvia la scena con un salto.
  Ora una scena aperta dal suo ingresso gioca la catena in ogni caso, e un clic dentro
  una catena la completa invece di lasciare la scena (`player.ts`, test in
  `player.test.ts`).
- **Durante lo scrub l'evidenziazione di un grafico appariva prima di metà barra**:
  un'evidenziazione assente ricadeva su quella del passo. Ora vale `-1` finché la
  testina non supera la metà (`runtime/data.ts`).
- **La gara di barre non cambiava anno**: il titolo non era un campo per passo. Ora
  lo è, e il runtime lo aggiorna anche dal vivo.
- Una flip card ferma mostrava sempre il fronte, anche salvata sul retro.

## Verifiche

- `motion.test.ts` (39 test): fotogrammi di entrata, uscita, enfasi e archi,
  transizioni, curve, campi per passo, conteggio dei numeri, tipi di grafico e loro
  XML PPTX, cornici, stili interattivi, modifiche del movimento, scrub di un contatore
  e di una gara di barre, ogni voce nuova di Inserisci creata e salvata.
- Nel browser, su una presentazione nuova: **+ Movimento → Pop** sul titolo crea il
  passo 02 e la barra «text · Pop»; la testina a metà barra mostra il titolo a opacità
  0,81 e scala 0,97; l'enfasi Battito ×3 dall'ispettore rinomina la barra «Pop, Battito
  ×3»; presentando, il player esegue entrambe (scala 1,08 al 70 %, tre iterazioni
  additive). La transizione Zoom compare come clip «Zoom · 0.45 s».

## Limiti

- I mockup e il Ken Burns chiedono immagini: senza file l'inserimento non parte.
- L'interruttore ha senso solo con due opzioni; con più opzioni l'ispettore lo dice.
- Le enfasi e i percorsi ad arco non hanno equivalente in PPTX: l'esportazione tiene
  lo stato di ogni passo, non il movimento.
