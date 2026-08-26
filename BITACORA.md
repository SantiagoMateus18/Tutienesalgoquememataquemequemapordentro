# Bitácora del instrumento de partículas

**Unidad:** U3 · Forces Instrument  
**Fecha de corte:** 26 de agosto de 2026  
**Autor:** Santiago Mateus  
**Sesión:** antes de la sesión 4

> Esta bitácora reconstruye la relación entre intención, arquitectura, decisiones de diseño, pruebas y cambios realizados con IA. Las observaciones marcadas como **pendientes** deben completarse después de ejecutar la prueba correspondiente.

## 1. Instrumento funcional y publicado

- **URL pública:** [Forces Instrument en GitHub Pages](https://juanferfranco.github.io/forces-instrument-u3/)
- **Modo LAB:** se activa al cargar la aplicación. Muestra el panel, el atractor y los ejes. La tecla `P` alterna entre LAB y PERFORMANCE. La implementación está en [`src/main.js`](src/main.js#L110-L137).
- **Modo PERFORMANCE:** oculta el panel y los auxiliares visuales. Se conserva el render y el control orbital. La lógica está en [`src/main.js`](src/main.js#L110-L122).
- **Estado de verificación local:** el comando habitual es `npm run build`. Antes de la presentación debo confirmar que el build actual pasa y que la URL pública abre sin errores críticos de WebGPU.
- **Requisitos de ejecución:** navegador con WebGPU habilitado y Node.js 20.19+ o 22.12+. Ver [`README.md`](README.md#L8-L24).

## 2. Mapa del sistema

```mermaid
flowchart TD
  A[Teclado y puntero] --> B[parámetros / uniforms]
  B --> C[compute GPU]
  C --> D[estado: posición y velocidad]
  D --> E[material de partículas]
  E --> F[InstancedMesh y cámara]
  F --> G[Pantalla]
```

| Parte | Qué hace | Evidencia |
|---|---|---|
| Estado | Guarda posición y velocidad de cada partícula en buffers GPU. | [`createSimulation.js`](src/simulation/createSimulation.js#L18-L20) |
| Fuerzas | Suma viento, fuerza radial, vórtice, drag y explosión localizada. | [`createSimulation.js`](src/simulation/createSimulation.js#L64-L108) |
| Integración | Actualiza primero la velocidad y luego la posición con Euler semiimplícito. | [`createSimulation.js`](src/simulation/createSimulation.js#L110-L128) |
| Condiciones de borde | Reintroduce partículas mediante coordenadas periódicas. | [`createSimulation.js`](src/simulation/createSimulation.js#L123-L126) |
| Render | Usa `SpriteNodeMaterial`, una máscara circular y `InstancedMesh`. | [`createSimulation.js`](src/simulation/createSimulation.js#L132-L166) |
| Parámetros | Expone `dt`, `timeScale`, límites, tamaño, fuerzas y parámetros de explosión. | [`parameters.js`](src/simulation/parameters.js#L6-L31) |
| Cámara | Perspectiva con `OrbitControls`; el puntero se proyecta sobre el plano Z=0. | [`main.js`](src/main.js#L25-L65) |
| Panel LAB | Permite editar escala temporal, velocidad, tamaño y fuerzas. | [`labPanel.js`](src/ui/labPanel.js#L56-L116) |
| Teclado | Centraliza presets, fuerza radial, viento, vórtice, tamaño, explosiones y pausa. | [`main.js`](src/main.js#L145-L220) |

### Flujo de un frame

1. El listener de teclado o puntero modifica un valor CPU.
2. El render loop decide si la simulación está activa según `F` y `motionBlend`.
3. `renderer.compute(updateParticles)` ejecuta el cálculo masivo en GPU.
4. La fuerza total modifica `v`.
5. La integración modifica `p`.
6. El material lee el buffer de posición y dibuja las instancias.

## 3. Ficha de fuerzas

### Fuerza radial

El atractor es `params.attractor` y la partícula está en `p`:

$$
\vec d = \vec a - \vec p,\qquad
\hat d = \frac{\vec d}{\max(|\vec d|,\epsilon)},\qquad
\vec F_r = \hat d\frac{k}{\max(|\vec d|,\epsilon)^2}\,e_r
$$

- **Parámetros:** `attractor`, `radialStrength`, `softening`, `radialEnabled`.
- **Dirección:** si `radialStrength > 0`, apunta al atractor; si es negativa, se aleja.
- **Predicción:** con velocidad inicial cero y radial positiva, las partículas deben acelerar hacia el cursor. Al invertir el signo, deben alejarse.
- **Decisión:** se conserva `softening` para evitar una singularidad cuando una partícula se acerca demasiado al atractor.

### Viento

$$
\vec F_w = \vec{wind}\,e_w
$$

- Es una fuerza constante independiente de la posición.
- **Predicción:** con viento `+X` y las demás fuerzas aisladas, la velocidad X debe crecer positivamente.
- **Parámetros:** `wind`, `windEnabled`.

### Vórtice

$$
\vec F_v = (\hat z \times \hat d)\,s_v\,e_v
$$

- Es tangencial al radio respecto del atractor.
- **Predicción:** debe introducir giro y no solo acercamiento o alejamiento.
- **Parámetros:** `vortexStrength`, `vortexEnabled`.

### Drag

$$
\vec F_d = -c\vec v\,e_d
$$

- Se opone a la velocidad actual.
- **Predicción:** al aumentar `dragCoefficient`, el movimiento debe perder velocidad más rápido.
- **Parámetros:** `dragCoefficient`, `dragEnabled`.

### Explosión de `L`

La explosión toma como centro el atractor, que coincide con la ubicación del cursor proyectada sobre Z=0. Su intensidad cae con la distancia dentro de `explosionRadius`:

$$
\vec F_x = \hat r\,s_x\,\operatorname{clamp}\left(\frac{R-|\vec r|}{R},0,1\right)e_x
$$

- **Mini explosiones:** se generan mientras `L` está presionada.
- **Explosión grande:** se dispara una vez al superar tres segundos de pulsación continua.
- **Predicción:** las partículas cercanas al cursor deben recibir un impulso hacia afuera más fuerte que las lejanas.
- **Decisión:** la explosión se aplica directamente al estado de velocidad para que también sea visible cuando el sistema está pausado por `F`.

### Integración

El sistema usa Euler semiimplícito:

$$
\vec v_{t+\Delta t}=\vec v_t+\vec F\Delta t,\qquad
\vec p_{t+\Delta t}=\vec p_t+\vec v_{t+\Delta t}\Delta t
$$

El paso base es `dt = 1/60`, modulado por `timeScale` y `motionBlend`. Ver [`createSimulation.js`](src/simulation/createSimulation.js#L55-L128) y [`parameters.js`](src/simulation/parameters.js#L7-L15).

## 4. Registro de pruebas

| Prueba | Configuración | Predicción | Observación | Decisión |
|---|---|---|---|---|
| 1. Inercia | Preset `1`, fuerzas externas aisladas | La velocidad existente se conserva aproximadamente | **Pendiente de registrar en LAB** | Comparar desplazamiento antes/después |
| 2. Fuerza constante +X | Preset `2`, viento activo | `v.x` crece positivamente | **Pendiente de registrar en LAB** | Verificar dirección y aceleración |
| 3. Atracción | Preset `3`, radial positiva | Las partículas se acercan al atractor | **Pendiente de registrar en LAB** | Mantener signo positivo |
| 4. Repulsión | Preset `4`, radial negativa | Las partículas se alejan del atractor | **Pendiente de registrar en LAB** | Comparar con prueba 3 |
| 5. Vórtice | Preset `5`, radial suave y tangencial | Aparece giro alrededor del atractor | **Pendiente de registrar en LAB** | Confirmar que no sea solo atracción |
| 6. Explosión central | Mantener `L` menos de tres segundos con el cursor sobre una zona densa | Sale una onda corta desde el cursor | **Pendiente de registrar en LAB** | Ajustar `explosionStrength` solo si no es perceptible |
| 7. Explosión cargada | Mantener `L` más de tres segundos | El radio y el impulso deben ser mayores que en la prueba 6 | **Pendiente de registrar en LAB** | Conservar el umbral de tres segundos |

## 5. Score visual

**Referencia sonora:** *LesAlpx*.

| Tramo | Intención visual | Control conducido |
|---|---|---|
| Entrada | Mostrar el campo de partículas y establecer una tensión radial baja. | Cursor, `F` para iniciar gradualmente |
| Construcción | Hacer más evidente el flujo y la densidad de las ráfagas. | `U/I`, `ArrowUp/Down`, `A/D` |
| Clímax | Producir una perturbación localizada y expansiva. | `L` corta para mini explosiones; `L` sostenida para explosión grande |
| Descenso | Reducir velocidad y dejar que el sistema se estabilice. | `F` para detener gradualmente; `J/K` para modular vórtice |
| Cierre | Recuperar una configuración legible y dejar espacio visual. | `R`, `C/B`, cursor |

El audio no controla automáticamente la simulación: la interpretación se conduce manualmente mediante pocos controles expresivos.

## 6. Bitácora de IA

| Momento | Prompt o intención | Cambio aceptado | Corrección, prueba o rechazo |
|---|---|---|---|
| 1 | Cambiar la nube cúbica inicial por un sistema astral y conservar propiedades y teclas. | Se exploraron distribuciones espirales, estrella y órbitas. | Se rechazó el reemplazo completo del mapeo de teclas. |
| 2 | Hacer natural la transición U/I/O y cambiar enfoques con 1/2/3. | Se propuso un blend gradual y objetivos de cámara. | Se corrigió un blend invertido que congelaba el sistema. |
| 3 | Activar movimiento solo con `L` y frenar al soltar. | Se añadió una compuerta y frenado progresivo. | Después se deshizo por petición del estudiante. |
| 4 | Convertir `Espacio` en explosión según la duración. | Se implementó radio variable y explosión radial. | Después se deshizo por petición del estudiante; `Espacio` volvió a invertir radial. |
| 5 | Dar estética morada astral y crear explosiones con `L`. | Se modificaron fondo, partículas, panel y fuerza localizada. | Se corrigió la expresión de falloff al aparecer un pipeline WebGPU inválido. |
| 6 | Iniciar pausado y usar `F` para arrancar/detener gradualmente. | Se añadió `motionBlend` y rampa de entrada/salida. | Se conservó sin tocar el resto del mapeo. |
| 7 | Formar ráfagas; U girar, I fusionar/expandir y O formar shuriken. | Se añadió una distribución de brazos y objetivos astrales. | Debe validarse visualmente y comprobarse el build actual antes de presentar. |

### Criterios de aceptación

- Mantener el cálculo masivo en GPU.
- No actualizar partículas con un bucle JavaScript por frame.
- Conservar la arquitectura estado → fuerzas → integración → render.
- Probar cada cambio con `npm run build` y una observación en LAB.
- Rechazar cualquier cambio que rompa el mapeo de teclas o produzca errores críticos de WebGPU.

## 7. Autoevaluación ponderada

Las valoraciones siguientes son **provisionales**. Deben actualizarse con enlaces a capturas, observaciones fechadas o commits antes de la presentación.

| Criterio | Peso | Qué demuestra la evidencia | Valoración (0-100) | Aporte ponderado | Evidencia |
|---|---:|---|---:|---:|---|
| Trazabilidad y comprensión del sistema | 25 | Puedo ubicar estado, fuerzas, integración, render, controles y cambios de IA. | 80 | 20.00 | [Mapa del sistema](#2-mapa-del-sistema), [`createSimulation.js`](src/simulation/createSimulation.js), [`main.js`](src/main.js) |
| Verificación del algoritmo de fuerzas | 25 | Aislé fuerzas, formulé predicciones y comparé resultados. | 75 | 18.75 | [Ficha de fuerzas](#3-ficha-de-fuerzas), [Registro de pruebas](#4-registro-de-pruebas) |
| Diseño de fuerzas e intención | 20 | Las fuerzas producen una intención perceptible y no una trayectoria dibujada. | 80 | 16.00 | [Explosión de `L`](#explosión-de-l), [Score visual](#5-score-visual) |
| Instrumento, score e interpretación | 15 | El score conecta escucha y controles manuales. | 80 | 12.00 | [Score visual](#5-score-visual), [Controles en `README.md`](README.md#L35-L55) |
| Experimentación y criterio frente a la IA | 10 | Comparé alternativas, corregí errores y rechacé cambios incompatibles. | 70 | 7.00 | [Bitácora de IA](#6-bitácora-de-ia) |
| Entrega técnica y documentación | 5 | La URL abre y la bitácora permite verificar el proceso. | 80 | 4.00 | [Instrumento funcional y publicado](#1-instrumento-funcional-y-publicado), [`README.md`](README.md) |
| **Total** | **100** |  |  | **77.75 / 100** |  |

### Evidencias que faltan completar

- [ ] Captura de LAB con cada una de las cinco pruebas base.
- [ ] Observación escrita después de cada predicción.
- [ ] Captura de PERFORMANCE sin el panel.
- [ ] Verificación de la URL pública en ventana incógnita.
- [ ] Resultado exitoso de `npm run build` sobre la versión final.
- [ ] Enlace a un commit o diff que permita identificar los cambios aceptados de IA.
- [ ] Sustituir las valoraciones provisionales por la autoevaluación definitiva.

## Fuentes del proyecto

- [`README.md`](README.md)
- [`GUIA_ESTUDIANTE.md`](GUIA_ESTUDIANTE.md)
- [`PRUEBAS_Y_DEPURACION.md`](PRUEBAS_Y_DEPURACION.md)
- [`src/main.js`](src/main.js)
- [`src/simulation/createSimulation.js`](src/simulation/createSimulation.js)
- [`src/simulation/parameters.js`](src/simulation/parameters.js)
- [`src/ui/labPanel.js`](src/ui/labPanel.js)
