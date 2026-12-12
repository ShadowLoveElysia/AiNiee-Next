'use strict'

const $ = selector => document.querySelector(selector)
const all = selector => document.querySelectorAll(selector)
const root = document.documentElement

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  svg.classList.add('ico')
  svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#' + name)
  svg.append(use)
  return svg
}
all('[data-icon]').forEach(el => el.replaceWith(icon(el.dataset.icon)))

const theme = $('#theme')
function selectTheme(dark) {
  root.dataset.theme = dark ? 'night' : 'day'
  theme.replaceChildren(icon(dark ? 'sun' : 'moon'))
  theme.setAttribute('aria-label', dark ? '切换到浅色模式' : '切换到深色模式')
}
try {
  selectTheme(localStorage.getItem('ainiee-site-theme') !== 'day')
} catch {
  selectTheme(true)
}
theme.onclick = () => {
  selectTheme(root.dataset.theme !== 'night')
  try {
    localStorage.setItem('ainiee-site-theme', root.dataset.theme)
  } catch {
    // Restricted storage only affects persistence across visits.
    theme.title = '主题仅在当前页面生效'
  }
}

function menu(open) {
  $('#navigation').classList.toggle('open', open)
  $('#toggle').setAttribute('aria-expanded', String(open))
  $('#toggle').replaceChildren(icon(open ? 'close' : 'menu'))
}
$('#toggle').onclick = () => menu(!$('#navigation').classList.contains('open'))
document.addEventListener('click', event => {
  if ($('#navigation').classList.contains('open') && !event.composedPath().includes($('#toggle'))) menu(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#navigation').classList.contains('open')) {
    menu(false)
    $('#toggle').focus()
  }
})
const navLinks = Array.from(all('nav a[href^="#"]'))
const header = $('.topbar')
let lastScroll = 0
function highlightSection() {
  const current = navLinks.filter(link => $(link.hash).getBoundingClientRect().top < innerHeight * .35).pop()
  for (const link of navLinks) {
    if (link === current) link.setAttribute('aria-current','location')
    else link.removeAttribute('aria-current')
  }
  header.classList.toggle('pinned', scrollY > 60)
  if (Math.abs(scrollY - lastScroll) > 5 || scrollY < 80) {
    header.classList.toggle('away', scrollY > 80 && scrollY > lastScroll)
    lastScroll = scrollY
  }
}
highlightSection()
window.addEventListener('scroll', highlightSection, {passive:true})
window.addEventListener('resize', highlightSection)

function drawField() {
  const tile = document.createElement('canvas')
  tile.width = tile.height = 192
  const brush = tile.getContext('2d')
  if (brush) {
    const texture = brush.createImageData(tile.width, tile.height)
    for (let i = 0; i < texture.data.length; i += 4) {
      const gray = Math.random() * 255
      texture.data.set([gray,gray,gray,255], i)
    }
    brush.putImageData(texture,0,0)
    $('.grain').style.backgroundImage = 'url(' + tile.toDataURL() + ')'
  }
  const letters = 'か문あ文Aeよß云山àあ言한語風の去あÉ하水あñÜa'
  const field = $('.dust')
  let seed = 302
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const rows = 11
  const columns = Math.min(19, Math.max(6, Math.round(innerWidth / 94)))
  for (let i = 0; i < rows*columns; i++) {
    const x = (i % columns + random()) / columns
    const y = (Math.floor(i / columns) + random()) / rows
    const depth = random()
    if ((y > .39 && y < .61 && Math.abs(.5-x) < .39) || random() < .26) continue
    const el = document.createElement('span')
    el.textContent = letters[Math.floor(random() * letters.length)]
    Object.assign(el.style, {left:x*100+'%', top:y*100+'%', fontSize:8+depth*5+'px',
      opacity:.22+depth*.58, animationDelay:-random()*11+'s'})
    el.style.setProperty('--duration', 6+random()*11+'s')
    el.style.setProperty('--shift', random()*38-19+'px')
    field.append(el)
  }
}
drawField()
const art = $('.art')
const motion = $('#motion')
function pauseMotion(paused) {
  art.classList.toggle('paused', paused)
  motion.setAttribute('aria-label', paused ? '播放背景动画' : '暂停背景动画')
  motion.replaceChildren(icon(paused ? 'play' : 'pause'))
}
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)')
pauseMotion(motionPreference.matches)
motionPreference.addEventListener('change', e => pauseMotion(e.matches))
motion.onclick = () => pauseMotion(!art.classList.contains('paused'))
new IntersectionObserver(([entry]) => {
  art.classList.toggle('offscreen', !entry.isIntersecting)
}).observe(art)

all('[data-example]').forEach(button => {
  button.onclick = () => {
    all('[data-example]').forEach(item => item.setAttribute('aria-pressed', String(item === button)))
    all('[data-panel]').forEach(item => { item.hidden = item.dataset.panel !== button.dataset.example })
  }
})

const examples = {
  names(active) {
    $('#alias').textContent = active ? '秋站长' : '小秋'
    $('#volume').textContent = active ? '第 3 卷 · 新任站长' : '第 1 卷 · 海边的初遇'
    $('#role').textContent = active ? '小秋升任站长。同事在车站里改用职务称呼。' : '青梅竹马之间使用昵称。后续卷册的身份变化不会改动本卷设定。'
    return active ? '切换到第 1 卷' : '切换到第 3 卷'
  },
  format(active) {
    $('[data-panel="format"]').classList.toggle('show', active)
    return active ? '隐藏保护标记' : '查看保护标记'
  },
  resume(active) {
    $('progress').value = active ? 100 : 68
    $('#percent').textContent = active ? '已完成 · 100 / 100 段' : '已暂停 · 68 / 100 段'
    $('#cache').textContent = active ? '沿用 68 段缓存，本次翻译剩余 32 段' : '前 68 段已存入项目缓存。恢复任务时从第 69 段继续。'
    return active ? '重置示例' : '模拟恢复'
  },
  review(active) {
    $('#revision').textContent = active ? '海风吹动了窗帘。' : '海风使窗帘摇动了。'
    return active ? '撤销修改' : '采纳建议'
  }
}
all('[data-try]').forEach(button => {
  let active = false
  const id = button.closest('[data-panel]').dataset.panel
  button.onclick = () => {
    active = !active
    button.replaceChildren(examples[id](active), icon('arrow'))
  }
})

const packages = {
  windows: [
    ['安装版 · EXE','Windows x64，按向导完成安装','Windows-x64-setup.exe'],
    ['便携版 · ZIP','Windows x64，解压后运行 AiNiee-Next.exe','Windows-x64-portable.zip']
  ],
  macos: [
    ['磁盘映像 · DMG','Apple Silicon，macOS 14 或更高版本','macos-arm64.dmg'],
    ['应用包 · TAR.GZ','Apple Silicon，解压后移入应用程序','macos-arm64.app.tar.gz']
  ],
  linux: [
    ['便携版 · AppImage','Linux x64，赋予执行权限后运行','linux-x64.AppImage'],
    ['安装包 · DEB','适用于 Debian / Ubuntu x64','linux-x64.deb']
  ]
}

function selectOS(os) {
  all('[data-os]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.os === os)))
  const links = packages[os].map(([title,description,file]) => {
    const link = document.createElement('a')
    link.className = 'package'
    link.href = 'https://github.com/ShadowLoveElysia/AiNiee-Next/releases/latest/download/AiNiee-Next-' + file
    const text = document.createElement('span')
    const detail = document.createElement('small')
    detail.textContent = description
    text.append(title, detail)
    link.append(text,icon('down'))
    return link
  })
  $('#packages').replaceChildren(...links)
}
const dialog = $('#downloads')
all('[data-download]').forEach(button => {
  button.onclick = () => {
    const os = /Macintosh/.test(navigator.userAgent) ? 'macos' : /Linux x86_64/.test(navigator.userAgent) ? 'linux' : 'windows'
    selectOS(button.dataset.download || os)
    dialog.showModal()
  }
})
all('[data-os]').forEach(button => { button.onclick = () => selectOS(button.dataset.os) })
$('#dismiss').onclick = () => dialog.close()
dialog.onclick = event => {
  if (event.target !== dialog) return
  const box = dialog.getBoundingClientRect()
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close()
}
