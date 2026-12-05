import sharp from 'sharp';
import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

// Replicate __dirname for ES Modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const inputFile = process.argv[2];
if (!inputFile) {
    console.error('\nError: Please provide an input image path.');
    console.error('Usage: pnpm generate-icon <path-to-your-image>\n');
    process.exit(1);
}

if (!fs.existsSync(inputFile)) {
    console.error(`\n❌ Error: Input file not found at "${inputFile}"`);
    process.exit(1);
}

const outputFile = path.resolve(__dirname, '../src-tauri/app-icon-square.png');
const finalSize = 1024;

console.log(`[1/2] Resizing "${inputFile}" to a ${finalSize}x${finalSize} square...`);

sharp(inputFile)
    .resize(finalSize, finalSize, {
        fit: 'cover', // Crop to cover both dimensions
        position: 'center', // Crop from the center
    })
    .toFile(outputFile)
    .then(() => {
        console.log(`      -> Successfully created temporary square icon at "${outputFile}"`);
        console.log('[2/2] Generating Tauri icons...');
        try {
            // Use execSync to run the tauri command and show its output
            execSync(`pnpm tauri icon "${outputFile}"`, { stdio: 'inherit' });
            console.log('\n✅ All icons generated successfully!');
        } catch (error) {
            console.error('\n❌ Error: Failed to generate Tauri icons.', error.message);
            process.exit(1);
        }
    })
    .catch(err => {
        console.error('\n❌ Error: Failed to resize image.', err.message);
        process.exit(1);
    });