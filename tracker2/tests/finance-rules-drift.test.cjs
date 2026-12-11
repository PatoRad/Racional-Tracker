const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const leer = (...p) => fs.readFileSync(path.join(__dirname, ...p), 'utf8').replace(/\r\n/g, '\n');

// Sin emulador: las reglas candidatas deben contener intacto el bloque de inversiones vigente.
test('las reglas candidatas conservan las reglas de inversiones de producción', () => {
  const vigente = leer('..', '..', 'firestore.rules');
  const inicio = vigente.indexOf('  match /databases');
  const fin = vigente.indexOf('    match /{path=**}');
  assert.ok(inicio >= 0 && fin > inicio);
  assert.ok(leer('..', 'firestore.production-candidate.rules').includes(vigente.slice(inicio, fin)),
    'firestore.rules cambió: actualizar tracker2/firestore.production-candidate.rules');
});
