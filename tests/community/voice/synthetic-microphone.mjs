// Substitute only the microphone input. Browser permission errors, Web Audio, resampling, upload,
// Node pairing, the recognizer and the workbench's original draft editor still run normally.
export function syntheticMicrophone(wav) {
  globalThis.voiceTest = { opened: 0, ended: 0, finishedInputs: [], captured: {}, deny: false }
  const observed = globalThis.voiceTest
  // The synthetic speaker and the real recorder have independent audio clocks. Observe the
  // recorder port without replacing its handler so the test stops after audio reaches it.
  const Worklet = globalThis.AudioWorkletNode
  globalThis.AudioWorkletNode = class extends Worklet {
    constructor(context, name, options) {
      super(context, name, options)
      if (name !== 'teloa-voice-capture') return
      const sample = (observed.captured[observed.opened] = { heard: false, tail: 0 })
      this.port.addEventListener('message', ({ data }) => {
        if (data.some((value) => Math.abs(value) > 0.002)) {
          sample.heard = true
          sample.tail = 0
        } else if (sample.heard) sample.tail += data.length / context.sampleRate
      })
      this.port.start()
    }
  }
  observed.delivered = () =>
    observed.finishedInputs.includes(observed.opened) &&
    observed.captured[observed.opened]?.tail > 0.25
  navigator.mediaDevices.getUserMedia = async () => {
    const inputId = ++observed.opened
    if (observed.deny) throw new DOMException('Denied', 'NotAllowedError')
    const context = new globalThis.AudioContext()
    const output = context.createMediaStreamDestination()
    const room = context.createConstantSource()
    room.offset.value = 0
    room.connect(output)
    room.start()
    const source = context.createBufferSource()
    if (wav) {
      const bytes = Uint8Array.from(atob(wav), (v) => v.charCodeAt(0))
      source.buffer = await context.decodeAudioData(bytes.buffer)
    } else {
      const tone = context.createBuffer(1, 16000, 16000)
      const samples = tone.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = 0.4 * Math.sin(i / 10)
      source.buffer = tone
    }
    source.connect(output)
    // A granted input track exists before the test speaker starts. Let the recorder attach to it.
    const playing = context.resume()
    void playing.catch(() => {})
    observed.speak = async () => {
      await playing
      source.start()
    }
    source.onended = () => {
      observed.finishedInputs.push(inputId)
    }
    const track = output.stream.getAudioTracks()[0],
      stop = track.stop.bind(track)
    track.stop = () => {
      if (track.readyState === 'ended') return
      stop()
      observed.ended++
      void context.close()
    }
    return output.stream
  }
}
