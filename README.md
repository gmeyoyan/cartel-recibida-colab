# Cartel recibida colab

Una app para armar entre todos un cartel con fotos para una recibida (u otra cosa!). El que organiza corre esto en su compu, define un template para el cartel con medidas, pone una clave y le pasa un link al grupo. Cada uno puede subir fotos (que los demas tambien pueden ver y usar), arma su versión del cartel y la publica. Al final se elige una y se arma automaticamente un pdf con las fotos al tamaño justo para imprimir y pegar.

## Qué necesitás

- [Node](https://nodejs.org) 18 o más nuevo.
- `cloudflared`, para el link que se comparte:
  - Windows: `winget install --id Cloudflare.cloudflared`
  - Mac: `brew install cloudflared`
  - Linux: bajalo de https://github.com/cloudflare/cloudflared/releases

## Cómo se usa

1. En la carpeta del proyecto: `node server.js`
2. Abrí http://localhost:8080 en esa misma compu.
3. En **Organizar** ponés la medida del cartel y el grosor de las bandas (es un marco con un hueco en el medio para meter la cara; 0 si lo querés lleno), el fondo (un color o una imagen PNG, JPG o SVG), los textos y la clave del grupo.
4. Tocás **Abrir link para el grupo**, después **Copiar mensaje**, y lo mandás al grupo (también se puede escanear el QR).
5. Cuando terminen, **Cerrar link** o Ctrl+C en la consola. El link se cierra solo a las 48 horas (lo cambiás en Organizar).

## Opciones

```
node server.js --puerto 8081 --datos D:\cumple-ana
```

- `--puerto`: por defecto 8080.
- `--datos`: carpeta donde se guarda todo. Por defecto `datos/` al lado de `server.js`.

## Dónde queda todo

En `datos/`: fotos, propuestas, el cartel y la clave. Para empezar de cero, borrás esa carpeta. Si copiás fotos a mano en `datos/fotos`, aparecen solas en la galería.

## Seguridad

Solo se organiza desde la compu que corre el server; el grupo entra por el link y necesita la clave. Cualquiera que tenga el link y la clave puede subir fotos, así que pasalos solo al grupo y cerrá el link cuando terminen.

## Licencia

MIT (ver `LICENSE`). Las fuentes de `public/fuentes` son OFL (ver `public/fuentes/OFL.txt`).
