# Notificaciones de la Bitácora

## Vinculación inicial (sin contratar un plan pago)

1. Crear una cuenta en OneSignal y una aplicación llamada **Bitácora de Seguridad Aérea**. Elegir canal **Web Push** y configuración **Custom Code**. La URL HTTPS del sitio es `https://lioneladrianlopez-source.github.io/bitacora-seguridad-aerea/`. Si el formulario pide solamente el origen, utilizar `https://lioneladrianlopez-source.github.io`.
2. Desactivar los prompts automáticos en OneSignal: el usuario activa avisos voluntariamente desde la portada. El código registra el worker en `/bitacora-seguridad-aerea/js/` (archivo `OneSignalSDKWorker.js`), separado del worker PWA existente.
3. En OneSignal, Settings → Keys & IDs, copiar el **App ID** (público). En GitHub, Settings → Secrets and variables → Actions → Variables, crear `ONESIGNAL_APP_ID` con este valor.
4. Crear/copiar una App API Key de OneSignal con permiso de envío. En GitHub, Settings → Secrets and variables → Actions → Secrets, crear `ONESIGNAL_API_KEY` con la clave. **No** colocar la clave en HTML, JSON, archivos del repositorio o chats.
5. En GitHub Actions, ejecutar `Actualización de Bitácora` (Run workflow). La publicación contiene el App ID, nunca la clave API. La primera ejecución con ambas credenciales registra las publicaciones ya existentes sin enviar avisos retrospectivos. Las ejecuciones siguientes envían avisos después de un despliegue exitoso.
6. Abrir la Bitácora en Android/Chrome, desplegar Notificaciones en el celular, elegir las categorías y permitir avisos. En iOS/iPadOS 16.4 o posterior, añadir a Inicio desde Safari y abrir la app instalada antes de conceder permiso. Para comprobar una notificación sin molestar a los lectores, usar un suscriptor de prueba en OneSignal.

Los filtros son inclusivos: si el aviso coincide con cualquiera de los temas elegidos, se envía una sola vez. El contenido del sitio se mantiene en GitHub Pages. Los lectores pueden guardar preferencias y darse de baja desde la portada. El SDK solo se carga al abrir el panel de notificaciones. El estado de huellas de publicaciones se guarda en `estado/notificaciones.json`, fuera de los archivos públicos. Las autorizaciones y entrega reales deben verificarse con un dispositivo y la cuenta configurada.

Referencias oficiales: https://documentation.onesignal.com/docs/en/web-sdk-setup y https://documentation.onesignal.com/reference/create-message .

## Sitios de interés
El panel conserva las seis etiquetas de OneSignal. El campo `otros` mantiene los valores históricos y, cuando hay nuevas selecciones, guarda una combinación `v2-N` que representa los siete temas: Novedades, Efemérides, Normativa RAAC, información AIS, seguridad operacional, formación técnica y nuevas altas del directorio. Cada tema se envía sólo a sus destinatarios mediante filtros de igualdad compatibles con el plan gratuito (máximo 200 entradas por mensaje). Los lectores existentes no quedan suscriptos automáticamente a los nuevos temas.

`scripts/vigilar_sitios.py` consulta los índices oficiales configurados en `SOURCES` en la ejecución diaria o manual; en los cambios de código revisa sólo las altas de `data/sitios-interes.json`. Las fuentes AIS dinámicas usan Chromium cuando está disponible. Cada fuente registra una línea de base silenciosa en su primera lectura satisfactoria; conserva lo conocido si no se puede consultar. La publicación muestra estado por fuente y fecha de detección, no fecha de vigencia. Sólo se anuncian documentos identificados por número/edición o enlace de documento. Actualizaciones silenciosas del contenido que conservan el mismo identificador/enlace, fichas individuales del MADHEL y NOTAM en tiempo real no forman parte de este seguimiento. Las nuevas altas del directorio se deduplican por destino.

El registro `estado/sitios-interes.json` se guarda fuera del sitio público. Las novedades detectadas se publican en `data/novedades-sitios.json` y los avisos sólo se procesan después de un despliegue exitoso. No se envía ninguna prueba masiva. Los cambios deben corroborarse en la fuente oficial antes de aplicarlos operativamente.
