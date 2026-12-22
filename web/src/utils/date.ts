function formatDate(value: string) {
  const date = new Date(value);
  const padZero = (num: number) => (num < 10 ? "0" : "") + num;

  const year = date.getFullYear();
  const month = padZero(date.getMonth() + 1);
  const day = padZero(date.getDate());
  const hours = padZero(date.getHours());
  const minutes = padZero(date.getMinutes());

  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

function getTimestamp() {
  return new Date().getTime();
}

export { formatDate, getTimestamp };
