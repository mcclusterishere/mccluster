# Accent images from a local ComfyUI (optional)

A shot can use one image made by ComfyUI running on the same machine (or on the Mac),
in place of a Blender set. The studio animates it like any still: a slow push with
the depth amount the shot gives.

1. Build a text-to-image workflow in ComfyUI and export it with "Save (API Format)".
2. In that JSON, put `{{prompt}}` where the positive text goes, `{{negative}}` where the
   negative text goes, and `"{{seed}}"` as the seed value.
3. Save it next to the episode, for example `accent-workflow.json`, and add to a shot:

```json
"accent": { "workflow": "accent-workflow.json", "prompt": "a rainy street at dusk, flat cartoon colours", "seed": 7 }
```

The studio only talks to ComfyUI on a loopback address (`comfy_url` in `studio.json`,
`http://127.0.0.1:8188` by default) and caches each image by workflow, prompt and seed.
With no ComfyUI running, the render stops at that shot with a clear message; shots
already finished stay cached, so the next run picks up from there.
On the laptop's small video memory, keep accent images to a few per episode and use a
small model; ComfyUI is not installed by any setup script.
