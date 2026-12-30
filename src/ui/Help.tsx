import { useId, useRef } from 'react'
import { fr } from '../shared/i18n'

const WORDS = {
  instance: [fr`Instance`, fr`Un Minecraft à part, avec sa version, ses mods, ses mondes et ses réglages. Ce que tu changes dans l'une ne touche pas les autres.`],
  loader: [fr`Loader`, fr`Le programme qui fait marcher les mods dans Minecraft : Fabric, Forge, NeoForge ou Quilt. Un mod fait pour l'un ne marche pas toujours avec un autre. Si tu ne sais pas, prends Fabric.`],
  snapshot: [fr`Snapshot`, fr`Une version d'essai de Minecraft, sortie avant la vraie. Elle peut avoir des bugs, et très peu de mods marchent avec.`],
  memory: [fr`Mémoire allouée`, fr`La part de la mémoire de ton ordinateur que Minecraft peut utiliser. Pas assez, il saccade ou plante. Trop, c'est le reste de l'ordinateur qui ralentit.`],
  java: [fr`Arguments Java`, fr`Des options données à Java, le programme qui fait tourner Minecraft. Tu n'en as pas besoin, sauf si un guide te dit quoi écrire.`],
  mod: [fr`Mod`, fr`Un ajout qui change le jeu : nouveaux objets, nouvelles créatures, meilleures performances…`],
  modpack: [fr`Modpack`, fr`Beaucoup de mods choisis pour aller ensemble, déjà réglés. Basalt crée une instance avec tout dedans.`],
  resourcepack: [fr`Pack de textures`, fr`Il change l'apparence des blocs, des objets et des menus, sans changer les règles du jeu.`],
  shader: [fr`Shader`, fr`Il change la lumière, les ombres et l'eau pour un jeu plus beau. Il demande un bon ordinateur.`],
  plugin: [fr`Plugin`, fr`Un ajout pour le serveur seulement : protections, économie, commandes… Les joueurs n'ont rien à installer.`],
  port: [fr`Port`, fr`Le numéro de la porte par laquelle les joueurs entrent sur ton ordinateur. Change-le seulement si tu as plusieurs serveurs.`],
  seed: [fr`Graine du monde`, fr`Le nombre ou le mot qui dessine le monde. La même graine donne le même monde, dans la même version du jeu.`],
} satisfies Record<string, [string, string]>
export type Word = keyof typeof WORDS

/** Un « ? » qui explique un mot en une phrase, au-dessus de tout le reste. */
export function Help({ word }: { word: Word }) {
  const id = useId(), button = useRef<HTMLButtonElement>(null), box = useRef<HTMLSpanElement>(null)
  const [title, text] = WORDS[word]
  const place = () => {
    const b = button.current!.getBoundingClientRect(), p = box.current!, w = p.offsetWidth, h = p.offsetHeight
    p.style.left = `${Math.max(12, Math.min(b.left + b.width / 2 - w / 2, innerWidth - w - 12))}px`
    p.style.top = `${b.bottom + 8 + h > innerHeight ? Math.max(12, b.top - 8 - h) : b.bottom + 8}px`
  }
  return <><button ref={button} type="button" className="help" aria-label={fr`Aide : ${title}`} popoverTarget={id}>?</button>
    {/* Dans une étiquette, un clic sur l'explication ne doit pas changer le réglage. */}
    <span ref={box} id={id} popover="auto" className="help-text" role="note" onToggle={e => { if (e.newState === 'open') place() }} onClick={e => e.preventDefault()}><strong>{title}</strong>{text}</span></>
}
