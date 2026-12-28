import type { BuiltinSkillSpec } from '@poietica/core-kernel'

export const SHOW_IMAGE_SKILL_NAME = 'show-image'

const DESCRIPTION = [
  'Show an existing image file to the user in the current conversation without adding it to your context.',
  'MUST use whenever you need to show or send the user an image file: screenshots, rendered charts, diagrams, photos,',
  'generated images, or any image the user asks to see.',
  'Triggers: "show me", "send me", "let me see", "show the screenshot", "display this image", an image file path.',
  'Zero context cost: the image appears in the conversation instead of entering your context.',
  'NOT for charts, diagrams, mockups or interactive views (use intelligent-ui), and NOT for reading an image you need',
  'to inspect yourself (use read).',
].join(' ')

const BODY = `# Show Image

Display one existing image file to the user at the point of your reply where you call \`show_image\`. The file is copied into the app's attachment store and is not added to your model context.

## When to use

- The user asks to see an image, screenshot, photo, rendered chart, diagram, or an image you generated.
- You produced or found an image file the user should receive.
- The image itself is the deliverable. Use \`read\` when you need to inspect an image yourself.

## When not to use

- Charts, diagrams, mockups or interactive views built from HTML: use \`intelligent_ui\` and read \`skill://intelligent-ui\` first.
- Several images in a gallery, comparison or custom layout: build an \`intelligent_ui\` view that references the local image paths.
- A running web page or dev server: use the built-in browser.
- Never paste the image path, a Markdown image, or a \`file://\` URL into your reply instead of calling the tool.

## Call

- \`path\`: absolute, or relative to the working directory. Relative paths must stay inside the working directory; paths outside it must be absolute.
- \`caption\`: optional short caption shown under the image and used as its alt text.
- Supported formats: png, jpg, jpeg, gif, webp, svg, heic. The format is checked from the file content, so a wrong extension is rejected. Convert other formats (bmp, tiff, ...) to PNG first.
- The file is copied when the tool runs, so later changes to the original file do not change what was shown.

## Result

- Success returns a short confirmation. Do not repeat the image as Markdown or describe it unless the user asks.
- If the tool rejects the path or format, fix the path or convert the file and retry once; report the concrete error if it still fails.
`

export function showImageSkill(): BuiltinSkillSpec {
  return { name: SHOW_IMAGE_SKILL_NAME, description: DESCRIPTION, body: BODY }
}
