# HOMEKIT 4K

Para investigar fallos de Camera.UI, HomeKit, HDS o HKSV3 y preparar futuras betas, consultar [la guía de diagnóstico y publicación](docs/DIAGNOSTICO_Y_BETAS.md). La referencia inicial es `0.8.4-beta.9`.

Auditar producción en modo de solo lectura. Mantener las identidades y emparejamientos HAP. No fusionar a `main` ni promover a `latest` sin confirmación explícita del usuario. Conservar los cambios existentes y actualizar la guía cuando se confirme una nueva causa o corrección.

## Argus

Para el editor del tablero, seguir la interacción de widgets de iOS/iPadOS: mantener presionado y arrastrar en el mismo gesto, redimensionar desde una esquina con respuesta elástica y ofrecer tamaños por widget. Las vistas previas deben recalcularse desde el diseño al iniciar el gesto, devolver a su lugar a los vecinos al pasar de largo y conservar los diseños de móvil y escritorio. Usar Glisse como referencia visual puntual para los controles del editor y verificar el Shadow DOM de Home Assistant antes de adoptar el paquete.
