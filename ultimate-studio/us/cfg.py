"""Config loading, preset/track resolution and the license guard.

Uses PyYAML when it is installed and a small built-in reader otherwise (Studio Python on Prime has no PyYAML).
The built-in reader handles the subset pipeline.yaml uses: nested block mappings, scalars, quoted strings,
inline [a, b] lists and # comments.
"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_CONFIG = os.path.join(ROOT, "config", "pipeline.yaml")
TRACKS = ("commercial", "research")


class TrackRefused(Exception):
    """The chosen track may not use a configured tool."""


def _scalar(s):
    s = s.strip()
    if not s:
        return None
    if s[0] in "\"'" and s[-1] == s[0]:
        return s[1:-1]
    if s.startswith("[") and s.endswith("]"):
        inner = s[1:-1].strip()
        return [_scalar(x) for x in inner.split(",")] if inner else []
    low = s.lower()
    if low in ("true", "yes"):
        return True
    if low in ("false", "no"):
        return False
    if low in ("null", "~"):
        return None
    if re.fullmatch(r"[-+]?\d+", s):
        return int(s)
    if re.fullmatch(r"[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?", s):
        return float(s)
    return s


def _strip_comment(line):
    out, q = [], None
    for i, ch in enumerate(line):
        if q:
            if ch == q:
                q = None
        elif ch in "\"'":
            q = ch
        elif ch == "#" and (i == 0 or line[i - 1] in " \t"):
            break
        out.append(ch)
    return "".join(out).rstrip()


def mini_yaml(text):
    root = {}
    stack = [(-1, root)]
    for raw in text.splitlines():
        line = _strip_comment(raw)
        if not line.strip():
            continue
        indent = len(line) - len(line.lstrip(" "))
        key, sep, rest = line.strip().partition(":")
        if not sep:
            raise ValueError("unsupported YAML line: %r" % raw)
        while stack and indent <= stack[-1][0]:
            stack.pop()
        parent = stack[-1][1]
        key = key.strip().strip("\"'")
        if rest.strip() == "":
            parent[key] = {}
            stack.append((indent, parent[key]))
        else:
            parent[key] = _scalar(rest)
    return root


def load(path=None):
    path = path or DEFAULT_CONFIG
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    try:
        import yaml  # type: ignore
        return yaml.safe_load(text)
    except ImportError:
        return mini_yaml(text)


def even(x):
    """Nearest even integer: 420p -> 746, 480p -> 854, 720p -> 1280, 1080p -> 1920 at 16:9."""
    return int(2 * round(float(x) / 2.0))


def resolve(cfg, preset=None, track=None, overrides=None):
    """Return one flat job dict: preset values, track components, tool registry entries, sizes."""
    preset = preset or cfg.get("preset", "poc-420")
    track = track or cfg.get("track", "commercial")
    if preset not in cfg["presets"]:
        raise KeyError("unknown preset %r (have: %s)" % (preset, ", ".join(cfg["presets"])))
    if track not in TRACKS:
        raise KeyError("unknown track %r (commercial or research)" % track)
    p = dict(cfg["presets"][preset])
    comps = dict(cfg["tracks"][track])
    for k, v in (overrides or {}).items():
        if k in p:
            p[k] = v
        else:
            comps[k] = v
    height = int(p["height"])
    width = even(height * float(p.get("aspect", 16 / 9.0)))
    job = {"preset": preset, "track": track, "width": width, "height": height, "settings": p,
           "components": comps, "mix": dict(cfg.get("mix", {})), "paths": dict(cfg.get("paths", {}))}
    job["tools"] = guard(cfg, track, comps)
    return job


def guard(cfg, track, comps):
    """Check every slot's tool against the track. Commercial refuses research-only or unverified tools."""
    used = {}
    tools = cfg.get("tools", {})
    for slot, name in comps.items():
        if slot == "stamp":
            continue
        name = name or "none"
        if name not in tools:
            raise TrackRefused("slot %s uses %r, which is not in the tool registry (add it with its license first)" % (slot, name))
        t = tools[name]
        allowed = list(t.get("tracks") or [])
        if not t.get("license_verified", False):
            allowed = [x for x in allowed if x == "research"]
        if track not in allowed:
            raise TrackRefused("the %s track refuses %r for slot %s: %s%s" % (
                track, name, slot, t.get("license", "license unknown"),
                "" if t.get("license_verified", False) else " (license not verified)"))
        used[slot] = {"tool": name, "license": t.get("license", ""), "license_verified": bool(t.get("license_verified")),
                      "needs_gpu": bool(t.get("needs_gpu", False)), "path": t.get("path")}
    return used


if __name__ == "__main__":
    import sys
    print(json.dumps(resolve(load(sys.argv[1] if len(sys.argv) > 1 else None)), indent=1))
