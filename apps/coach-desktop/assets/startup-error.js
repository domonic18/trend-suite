const retryButton = document.querySelector('#retry')
const retryLabel = document.querySelector('#retry-label')
const quitButton = document.querySelector('#quit')
const copyButton = document.querySelector('#copy')
const diagnosticText = document.querySelector('#diagnostic-text')
const feedback = document.querySelector('#feedback')

function showError(error) {
  diagnosticText.textContent = error.diagnostic
}

async function refreshError() {
  showError(await window.coachDesktop.getStartupError())
}

retryButton.addEventListener('click', async () => {
  retryButton.disabled = true
  retryLabel.textContent = '正在启动…'
  feedback.textContent = '正在重新准备学习环境，请稍候。'
  try {
    await window.coachDesktop.retry()
    await refreshError()
  } finally {
    retryButton.disabled = false
    retryLabel.textContent = '重新启动'
    feedback.textContent = ''
  }
})

quitButton.addEventListener('click', () => window.coachDesktop.quit())
copyButton.addEventListener('click', async () => {
  await window.coachDesktop.copyDiagnostics()
  feedback.textContent = '诊断信息已复制。'
})

window.coachDesktop.onStartupError(showError)
void refreshError()
