# Isolated openEMS full-wave FDTD runner container (GPL-3.0 boundary).
# Build: docker build -f scan/openems/Dockerfile -t labwired/openems:latest scan/openems
# openEMS and CSXCAD are GPL-3.0 and remain strictly isolated inside this image.
# simulate.py is original MIT code communicating solely via JSON and Touchstone files.

FROM ubuntu:24.04 AS builder

ENV DEBIAN_FRONTEND=noninteractive
ENV INSTALL_DIR=/opt/openems

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    ca-certificates \
    cmake \
    cython3 \
    git \
    libboost-chrono-dev \
    libboost-date-time-dev \
    libboost-dev \
    libboost-filesystem-dev \
    libboost-program-options-dev \
    libboost-serialization-dev \
    libboost-system-dev \
    libboost-thread-dev \
    libhdf5-dev \
    libtinyxml-dev \
    pkg-config \
    python3-dev \
    python3-h5py \
    python3-numpy \
    python3-pip \
    python3-scipy \
    python3-setuptools \
    python3-setuptools-scm \
    python3-venv \
    zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*

# Pin official openEMS-Project commit for reproducible builds.
ARG OPENEMS_COMMIT=4c2a4e7a3014f0e7d711b129ca03b03c56a77a88
WORKDIR /src
RUN git init openEMS-Project \
    && cd openEMS-Project \
    && git remote add origin https://github.com/thliebig/openEMS-Project.git \
    && git fetch --depth 1 origin "${OPENEMS_COMMIT}" \
    && git checkout --detach FETCH_HEAD \
    && git submodule update --init --recursive --depth 1 \
    && ./update_openEMS.sh "${INSTALL_DIR}" --njobs=3 --python --python-venv-mode site --python-use-network disable --disable-GUI

FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV INSTALL_DIR=/opt/openems
ENV PATH="${INSTALL_DIR}/venv/bin:${INSTALL_DIR}/bin:${PATH}"
ENV LD_LIBRARY_PATH="${INSTALL_DIR}/lib"

RUN apt-get update && apt-get install -y --no-install-recommends \
    libboost-chrono1.83.0 \
    libboost-date-time1.83.0 \
    libboost-filesystem1.83.0 \
    libboost-program-options1.83.0 \
    libboost-serialization1.83.0 \
    libboost-system1.83.0 \
    libboost-thread1.83.0 \
    libhdf5-103-1t64 \
    libhdf5-hl-100t64 \
    libtinyxml2.6.2v5 \
    python3 \
    python3-h5py \
    python3-numpy \
    python3-scipy \
    python3-venv \
    zlib1g \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /opt/openems /opt/openems
COPY simulate.py /app/simulate.py
COPY NOTICE.md /app/NOTICE.md

RUN useradd --create-home --uid 10001 runner \
    && chmod -R a+rX /opt/openems /app \
    && chmod a+x /app/simulate.py

USER runner
RUN /opt/openems/venv/bin/python3 -c "import CSXCAD, openEMS, numpy, h5py; print('CSXCAD', CSXCAD.__version__, 'openEMS', openEMS.__version__)"
WORKDIR /work
ENTRYPOINT ["/opt/openems/venv/bin/python3", "/app/simulate.py"]
