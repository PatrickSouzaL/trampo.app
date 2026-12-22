// Os botões do radar de vagas (ADR-039 D1): um por site da lista fechada. O `permissions.request` é a primeira chamada do
// clique (o navegador exige o gesto e mostra o aviso dele); desligar tira a permissão na hora. O estado na tela vem do
// Service Worker, que ouve o navegador: recusar o aviso, ou revogar pelas configurações, já aparece certo aqui.
import { browser } from "wxt/browser";

import type { PanelState } from "../../panel/panel-state";
import { RADAR_NAMES, RADAR_TEXTS, describeRadar, describeRadarToggle } from "../../panel/texts";
import { RADAR_ORIGINS, RADAR_PLATFORMS, type RadarPlatform } from "../../radar/platforms";

function toggle(platform: RadarPlatform, ligada: boolean): void {
  const site = { origins: [RADAR_ORIGINS[platform]] };
  // A recusa não muda nada na tela, e o erro não é registrado.
  (ligada ? browser.permissions.remove(site) : browser.permissions.request(site)).catch(() => undefined);
}

export function Radar({ radar }: { radar: NonNullable<PanelState["radar"]> }) {
  return (
    <details data-radar={radar.ligadas.length}>
      <summary>{describeRadar(radar.ligadas.length)}</summary>
      <p>{RADAR_TEXTS.oQue}</p>
      <p className="nota">{RADAR_TEXTS.permissao}</p>
      <ul className="sites">
        {RADAR_PLATFORMS.map((platform) => {
          const ligada = radar.ligadas.includes(platform);
          return (
            <li key={platform} data-site={platform} data-ligado={ligada}>
              <span>
                {RADAR_NAMES[platform]}: {ligada ? RADAR_TEXTS.ligado : RADAR_TEXTS.desligado}
              </span>
              <button type="button" onClick={() => toggle(platform, ligada)}>
                {describeRadarToggle(platform, ligada)}
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
