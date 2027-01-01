export function setRecordsStatus(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("records-status--error", isError);
}
