// Use the reviewed Blob URL directly. Recovery must never enqueue work.
export default function OversizedEdit({ url }: { url: string }) {
  return <p role="alert">
    This edit exceeds the 20 MiB Book limit. It stays in the Queue on this device.
    Download it before discarding or clearing the Queue. No new request is needed.
    <a className="image-download" href={url} download="arc-edit.png">Download full PNG</a>
  </p>
}
