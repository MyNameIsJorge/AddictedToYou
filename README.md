# Un día a la vez ♡

Una app privada y sencilla para registrar cada día, observar el progreso y celebrar los logros. Pensada para una sola persona.

## Qué incluye

- Check diario sobre el chocolate, tentaciones resistidas, estado de ánimo, deporte y una nota sobre los retos del día. Si se ha hecho deporte, se registran los minutos.
- Peso y selfie opcionales, más hasta seis fotos de comidas por día. Se pueden cambiar o borrar en cualquier momento.
- Racha actual, mejor racha, gráficas de los registros, evolución semanal de los minutos de deporte y galerías de selfies y comidas ordenadas por día. La media semanal de deporte se calcula por día registrado; los días sin registro no se cuentan como cero.
- Plan de 90 días desde el primer registro. La racha sigue visible, pero las recompensas se desbloquean por días sin dulces de chocolate acumulados: 7, 20, 33, 46, 59, 72 y 84 días. Un día difícil no borra el progreso anterior.
- Un dato rotativo en la portada sobre etiquetas, azúcares, salud dental y lo que se conoce sobre ultraprocesados, con enlace a su fuente.
- Una celebración al guardar el día, adaptada al estado de ánimo. En días difíciles ofrece una pausa breve de respiración.
- Edición y eliminación de registros anteriores, y exportación completa en JSON, incluidas las fotos en base64.

El tono de la app evita juzgar los días difíciles. Las gráficas de peso, ánimo y fotos son herramientas personales de observación; no atribuyen cambios de salud al consumo de chocolate.

## Desarrollo local

Requiere Node.js 22 o superior.

```powershell
Copy-Item .env.example .env
```

Edita `.env` con una contraseña larga y una cadena aleatoria de 32 caracteres o más para `SESSION_SECRET`. Después:

```powershell
npm ci
npm run dev
```

Abre <http://localhost:3000>. Para ejecutar las pruebas: `npm test`.

## Despliegue en Railway

1. Crea un servicio desde el repositorio de GitHub. Railway detecta `npm start`.
2. Añade un **volumen persistente** al servicio, montado en `/data`. La app usa automáticamente `RAILWAY_VOLUME_MOUNT_PATH` y guarda allí la base de datos SQLite y las fotos.
3. Configura las variables `APP_PASSWORD`, `SESSION_SECRET` (al menos 32 caracteres) y `NODE_ENV=production`. Railway proporciona `PORT`.
4. Genera un dominio para el servicio. Opcionalmente configura `/health` como healthcheck y activa las copias de seguridad del volumen.

No publiques `.env`, la base de datos, ni fotos en GitHub. El repositorio es público; los datos personales solo deben residir en el volumen privado. **Sin volumen, Railway perderá los registros en un nuevo despliegue.** Guarda además una copia periódica del JSON exportado o configura las copias de seguridad de Railway.

## Notas técnicas

Backend Express 5 con SQLite. Las fotos se guardan en la base de datos, con límite de 3 MB por imagen y acceso autenticado. La sesión usa una cookie `HttpOnly`, `SameSite=Strict`, y `Secure` en producción; se invalida al cerrar sesión. La app solo escucha en el puerto que le proporciona el entorno.
