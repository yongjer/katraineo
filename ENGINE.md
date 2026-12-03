# KataGo troubleshooting

This page lists common ways in which the provided KataGo fails to work out of the box, and how to resolve these issues.
When KataGo stops or does not start, Katraineo opens a dialog that says what most likely went wrong, shows the last lines
KataGo printed, and links to the part of this page about it (*Troubleshooting*).
If you find your problem is not in here, you can ask on the [Computer Go Community Discord](https://discord.gg/AjTPFpN) (use the #gui channel),
 providing detailed information about your error.


* [General](#General)
    * [GPU vs CPU](#CPU)
    * [AMD and Intel graphics cards](#AMD)
    * [KataGo model versions](#Models)
* [macOS specific help](#Mac)
* [Windows specific help](#Windows)
* [Linux specific help](#Linux)
    * [KataGo in Docker, for an NVIDIA card](#Docker)
* [A KataGo server (remote engine)](#Remote)



## <a name="General"></a> General

###  <a name="CPU"></a> GPU vs CPU

The bundled executables assume you have a compatible graphics card (GPU).
If you don't, KataGo will fail to start in ways that are difficult for Katraineo to pick up.

You can resolve this by switching to a CPU based KataGo version (named 'Eigen' after the library it uses): on Windows
and Linux, choose *CPU (Eigen AVX2)*, or *CPU (Eigen, any processor)* on an older processor, as the *KataGo build* under
*General & Engine Settings* (F8) and press *Download*. On macOS, install it with `brew install katago` and set the KataGo
path to it.

With an NVIDIA card, the *NVIDIA CUDA* and *NVIDIA TensorRT* builds there are faster than the bundled OpenCL one, once
NVIDIA's CUDA and cuDNN (or TensorRT) are installed in the versions the setting names. On Linux with Docker,
[*NVIDIA CUDA (Docker)*](#Docker) needs neither.

### <a name="AMD"></a> AMD and Intel graphics cards

The ROCm builds under *KataGo build* are much faster on an AMD card than the bundled OpenCL one:

* On Windows, choose the one for your graphics card (Radeon RX 6000, 7000 or 9000, or Ryzen AI Max). It has AMD's
  libraries in it, so it only needs a recent graphics driver. A message like "no ROCm-capable device is detected" most
  likely means that it is the build for another family of cards.
* On Linux, install ROCm 7.14 from AMD first.
* The first start with a model can take a minute, in which KataGo looks for the fastest way to run it on your card.

*Intel OpenVINO* is for Intel's graphics cards, also those in its processors, and *DirectML* (Windows) for any card with
DirectX 12 for which nothing else works. Both are KataGo's ONNX build, which needs the setting `onnxProvider`: Katraineo
gives it to KataGo unless your KataGo config file has one. To use the NPU of an Intel processor, add
`onnxOpenVINODeviceType = NPU` to the config file. These builds cannot contribute to KataGo's training.

Keep in mind that a CPU based engine can be significantly slower, and you may want to set your maximum number of
visits to a lower number to compensate for this.

###  <a name="Models"></a> KataGo model versions

KataGo models have changed over time, and loading a newer model with an older executable can lead to errors.
The transformer models, including the `b10c384h6nbt` model included with Katraineo, require KataGo v1.17.0 or later.
If you have selected an older KataGo binary of your own, either upgrade it or select an older model, such as one of
 the distributed training models available under 'Download Models'.

### Getting more information about errors

*KataGo log* in the main menu shows everything KataGo printed, including the command used to start it.
You can also run that command in a terminal to see KataGo's output directly.

## <a name="Mac"></a><img src="https://upload.wikimedia.org/wikipedia/commons/8/8a/Apple_Logo.svg" alt="macOs" height="35"/> For macOS users

The Apple Silicon app bundles a KataGo built with the Metal backend, which uses the GPU and Neural Engine and
requires macOS 15 or later. Intel Macs are no longer built: v2.1.0 was the last release for them.
If the bundled engine does not work on your machine, `brew install katago` and set the engine path to that binary
(e.g. `/opt/homebrew/bin/katago`).

##  <a name="Windows"></a><img src="https://upload.wikimedia.org/wikipedia/commons/5/5f/Windows_logo_-_2012.svg" alt="Windows" height="35"/> For Windows users

The bundled KataGo uses OpenCL. If it fails with a missing DLL, install the latest
[Microsoft Visual C++ Redistributable](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist).

## <a name="Linux"></a><img src="https://upload.wikimedia.org/wikipedia/commons/a/ab/Linux_Logo_in_Linux_Libertine_Font.svg" alt="Linux" height="35"/> For Linux users

### libzip compatibility

The most common KataGo issue relates to incompatible library versions, leading to an "Error 127".
A good alternative is to go [here](https://github.com/lightvector/KataGo) and compile KataGo yourself,
or to install it from your distribution, and set the KataGo path to it.

### <a name="Docker"></a> KataGo in Docker, for an NVIDIA card

On a Linux computer with an NVIDIA card and Docker, *NVIDIA CUDA (Docker)* is one of the *KataGo builds* under *General &
Engine Settings* (F8). *Download* fetches KataGo's CUDA build and the parts of CUDA 12.8 and cuDNN 9.8 it needs (1.0 GB,
from GitHub and NVIDIA), checks them, and tries KataGo out in a container. Nothing is installed on your system. NVIDIA's
libraries come under NVIDIA's license, which the download puts in its `licenses` folder.

It needs, and the setting says which of these is missing:

* **NVIDIA's driver**, version 570 or later: `nvidia-smi` shows it.
* **Docker Engine**, running: `sudo systemctl start docker`. Docker Desktop cannot use the graphics card on Linux, and
  Podman's `docker` command is not supported.
* **Permission to use Docker:** `sudo usermod -aG docker $USER`, then log out and in again. Members of that group can do
  anything on the computer that its administrator can.
* **The [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)**,
  which gives containers the graphics card. After installing it, run `sudo nvidia-ctk runtime configure --runtime=docker`
  and `sudo systemctl restart docker`. `docker run --rm --gpus all ubuntu nvidia-smi` shows whether it works.

Good to know:

* The container sees KataGo's own folder, the model and the config file, and has no network, except while contributing to
  KataGo's training. A config file that includes others, or that writes its log to a folder elsewhere, does not work there.
* It stops when Katraineo stops KataGo, and when the app closes.
* To remove it, choose another build, then delete the folder `katago-cudadocker` in
  `~/.local/share/io.github.yongjer.katraineo`. What stays is the Ubuntu image it ran in (80 MB), which
  `docker images --digests ubuntu` lists.

## <a name="Remote"></a> A KataGo server (remote engine)

The web version and the app for phones and tablets cannot run KataGo themselves: they connect to a KataGo server, such
as `katago-ws-server.mjs` on your computer (see *Web version* in the [README](README.md)). If the server does not answer:

* Check that the server is still running on the computer, and that the address under *General & Engine Settings →
  Remote engine* is the one it prints, token included.
* The device must reach the computer: the same network, and no firewall blocking the server's port (8766 by default).
* A page opened over https, such as the web version on GitHub Pages, can only connect to a `wss://` server: give the
  server a certificate (`--cert` and `--key`).
* Katraineo reconnects by itself a few times when a connection drops; *Try again* in the dialog starts over.
