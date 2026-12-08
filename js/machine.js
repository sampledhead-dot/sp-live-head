/* SP Live Head — la máquina de esta app. El resto de js/ es COMÚN con MPC-Head (misma base, mismo código: se copia con
 * `node tools/share.js`); lo que cambia entre máquinas se lee de aquí (SPL.MACHINE) y de los archivos propios de cada app
 * (SP: sp404.js, sp404link.js, splink-ext.js, sp-device.js · MPC: mpc.js, mpc-device.js). */
window.SPL_MACHINE = {
  id: 'sp', name: 'SP-404MK2', app: 'SP Live Head', slug: 'sp-live-head', key: 'splive', db: 'splivehead', ext: 'splive', me: 'splive',
  padOrder: 'top',          // pad 1 arriba a la izquierda (la SP); 'bottom' = pad 1 abajo a la izquierda (MPC)
  muteMax: 10,              // grupos de silencio
  tempo: 'bank',            // el tempo es del banco de patrones (manual v5.50 p. 89); 'pattern' = cada patrón el suyo (MPC)
  formats: ['sp', 'mpc'],   // abre proyectos de la SP y de la MPC Sample (en este orden)
  feat: { bus: true, pingpong: true, hold: true, vinyl: true, chromatic: true, usb: true, midi: true },
  patName: 'patrón', patNames: 'patrones'
};
