
import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
    build: {
        rollupOptions: {
            input: {
                main: resolve(process.cwd(), 'index.html'),
                verificarCorreo: resolve(
                    process.cwd(),
                    'verificar-correo.html',
                ),
            },
        },
    },
});
