docker run --rm -it \
    -p 7880:7880 -p 7881:7881/udp \
    -e LIVEKIT_KEYS="devkey: devsecret" \
    livekit/livekit-server \
    --dev
