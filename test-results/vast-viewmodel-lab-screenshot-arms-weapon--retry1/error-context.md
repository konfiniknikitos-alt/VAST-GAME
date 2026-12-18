# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: vast.spec.js >> viewmodel lab screenshot (arms + weapon)
- Location: tests/e2e/vast.spec.js:55:1

# Error details

```
Error: page.evaluate: TypeError: Cannot read properties of undefined (reading 'Vector3')
    at http://localhost:4173/assets/index-Cmz6opGA.js:4000:21470
    at _u.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71399)
    at ot.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71465)
    at ot.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71465)
    at ot.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71465)
    at ot.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71465)
    at ot.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71465)
    at ln.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71465)
    at ln.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71465)
    at pl.traverse (http://localhost:4173/assets/index-Cmz6opGA.js:5:71465)
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic:
    - generic:
      - generic: 30 / 90
      - generic: AK-47
    - generic: WASD движение · SHIFT бег · SPACE прыжок · ЛКМ огонь · ПКМ прицел · R перезарядка · H оружие
```